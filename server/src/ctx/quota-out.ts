import { CLOUD_AGENT_CODE, CLOUD_AGENT_PLUGIN, CLOUD_AGENT_ROOT_GROUPS, CTX_QUOTA_OUT_HOLD_MS, CTX_QUOTA_OUT_LEAF, cloudQuotaLeft, type CloudAgentGroupPatch, type CloudAgentWorkspace, type CloudQuotaAccount, type CtxGatewayAgent, type CtxGrant } from "@hx-aioa/protocol";
import { cachedAccountQuota } from "../cloud-agent/account-ops";
import { bridgedRunning } from "../cloud-agent/bridge-runs";
import type { CloudAgentHub } from "../cloud-agent/plugin";
import type { CloudAgentService } from "../cloud-agent/service";
import type { Core } from "../core";
import { ApiFail } from "../http";
import { type GrantPoints } from "./grant-points";
import { aop } from "../aop/run";

// 额度用完的记号与移出待命池 (#1158 P3): 读数剩 0 或派活收到 402 的 Agent 标 quotaOut, 不忙且没有有效桥接的移到 未使用/<平台>/额度用完
// 记号只放内存 (同 quota-watch.ts 的 lastLeft): 全站一个 Hub DO, 换实例丢了, 下一次带额度查列表时读数补上
const QUOTA_OUT = 402;
const BRIDGE_KIND = "cloud-user";
const BUSY = "busy";
const [ATTACHED_ROOT, , IDLE_ROOT] = CLOUD_AGENT_ROOT_GROUPS;

// 颁发人 + 网关 + agentId → 恢复时刻 (毫秒)
const marks = new Map<string, number>();
const keyOf = (uid: string, gateway: string, agentId: string) => `${uid}\n${gateway}\n${agentId}`;

/** 记一次额度用完; until 不给按 CTX_QUOTA_OUT_HOLD_MS 算。 */
export function markQuotaOut(uid: string, gateway: string, agentId: string, until?: number, now = Date.now()): void {
  marks.set(keyOf(uid, gateway, agentId), until && until > now ? until : now + CTX_QUOTA_OUT_HOLD_MS);
}

/** 还没到恢复时刻的记号; 到点的顺手删掉。 */
export function quotaOutUntil(uid: string, gateway: string, agentId: string, now = Date.now()): number | undefined {
  const k = keyOf(uid, gateway, agentId);
  const until = marks.get(k);
  if (until === undefined) return undefined;
  if (until > now) return until;
  marks.delete(k);
  return undefined;
}

/** 读数用完 (剩 0) 时那几项里最晚的恢复时刻; 没用完或读不出给 undefined, 用完但没给时刻给 null。 */
export function readingOut(q: CloudQuotaAccount | undefined): number | null | undefined {
  if (!q || cloudQuotaLeft(q) !== 0) return undefined;
  const at = q.meters.filter((m) => (m.unit === "percent" ? (m.percent ?? m.used) >= 100 : m.limit > 0 && m.used >= m.limit)).flatMap((m) => (m.resetAt ? [m.resetAt] : []));
  return at.length ? Math.max(...at) : null;
}

/** 给一个网关的列表行标 quotaOut / quotaResetAt (402 记号, 或这次读数剩 0); 返回要移出待命池的: 标了, 不忙, 还不在 额度用完 下的 (已移过的不再触发, 不多读不多写)。 */
export function markRows(uid: string, rows: CtxGatewayAgent[], quotas: Map<string, CloudQuotaAccount>, now = Date.now()): string[] {
  const out: string[] = [];
  for (const a of rows) {
    const read = a.accountId ? readingOut(quotas.get(a.accountId)) : undefined;
    const until = quotaOutUntil(uid, a.gateway, a.agentId, now) ?? (read === undefined ? undefined : (read ?? now + CTX_QUOTA_OUT_HOLD_MS));
    if (until === undefined) continue;
    a.quotaOut = true;
    a.quotaResetAt = until;
    if (!a.busy && a.group !== CTX_QUOTA_OUT_LEAF) out.push(a.agentId);
  }
  return out;
}

type P<K extends keyof GrantPoints> = GrantPoints[K];
type Groups = CloudAgentWorkspace["groups"];

const pathOf = (groups: Groups, id: string): string[] => {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const names: string[] = [];
  const seen = new Set<string>();
  for (let g = byId.get(id); g && !seen.has(g.id); g = g.parentId ? byId.get(g.parentId) : undefined) seen.add(g.id), names.unshift(g.name);
  return names;
};

/**
 * ctx.dispatch.recycle 的 core: agentIds 里不忙, 没有有效桥接令牌指着, 在 AIOA使用中 或 未使用 下 (人手放到别处的不碰),
 * 还不在 未使用/<平台>/额度用完 的, 一次 updateWorkspace 移过去 (缺的分组现建, 名字不动); 返回移了的。
 */
export const recycleCore =
  (core: Core) =>
  async ({ grant, gateway, agentIds }: P<"ctx.dispatch.recycle">["in"]): Promise<P<"ctx.dispatch.recycle">["out"]> => {
    if (!agentIds.length || !core.l2a.on(CLOUD_AGENT_PLUGIN, grant.uid)) return { moved: [] };
    const { placePatch } = await import("../cloud-agent/workspace");
    const { platformLabel, newGroupId } = await import("./dispatch");
    const svc = (core.l2a.get(CLOUD_AGENT_PLUGIN) as CloudAgentHub).of(grant.uid);
    const now = Date.now();
    const bridged = new Set(core.ctx.store.grants(grant.uid).flatMap((g) => (g.kind === BRIDGE_KIND && g.expires > now && g.target?.gateway === gateway && g.target.agentId ? [g.target.agentId] : [])));
    // 桥接转发不在发送表 (#1360): 在跑的并上 ctx_bridge 里等回调的
    const running = [...(await svc.runs(gateway)).filter((r) => r.status === "running"), ...await bridgedRunning(core, grant.uid, gateway, now)];
    const want = new Set(agentIds);
    const free = (c: CloudAgentWorkspace, groups: Groups, a: CloudAgentWorkspace["agents"][number]): string | undefined => {
      if (!want.has(a.id) || bridged.has(a.id) || a.status === BUSY || a.activity || running.some((r) => r.agentId === a.id || (!!a.accountId && r.accountId === a.accountId))) return undefined;
      const path = pathOf(groups, a.groupId);
      const platform = platformLabel(c.accounts.find((x) => x.id === a.accountId)?.platform);
      if (path[0] !== ATTACHED_ROOT.name && path[0] !== IDLE_ROOT.name) return undefined;
      return path.join("/") === [IDLE_ROOT.name, platform, CTX_QUOTA_OUT_LEAF].join("/") ? undefined : platform;
    };
    // 先看一眼, 没有要移的就不发写请求 (每次带额度查列表都会走到这里)
    const ws = await svc.workspace(gateway);
    if (!ws.agents.some((a) => free(ws, ws.groups, a))) return { moved: [] };
    const moved: string[] = [];
    await svc.updateWorkspace(gateway, (c) => {
      let groups = c.groups;
      const agents: NonNullable<CloudAgentGroupPatch["agents"]> = [];
      for (const a of c.agents) {
        const platform = free(c, groups, a);
        if (!platform) continue;
        const r = placePatch({ ...c, groups }, a.id, IDLE_ROOT.id, [platform, CTX_QUOTA_OUT_LEAF], a.name, newGroupId);
        groups = r.patch.groups ?? groups;
        agents.push(...(r.patch.agents ?? []));
        moved.push(a.id);
      }
      return { ...(groups !== c.groups ? { groups } : {}), agents };
    });
    return { moved };
  };

/** 移出待命池 (经切点, 插件可改成只标不移); 失败不影响调用方 (列表照给, 派活的原错照抛)。 */
export const recycle = (core: Core, grant: CtxGrant, gateway: string, agentIds: string[]) =>
  agentIds.length ? aop.run(core, "ctx.dispatch.recycle", { grant, gateway, agentIds }, recycleCore(core)).catch(() => ({ moved: [] })) : Promise.resolve({ moved: [] });

/** 派活收到 402: 记下这个 Agent 额度用完并移出待命池, 再把原错抛给调度方 (CLI 据此立刻换人)。 */
export const onQuotaFail = (core: Core, grant: CtxGrant, gateway: string, agentId: string) => async (e: unknown): Promise<never> => {
  if (e instanceof ApiFail && e.status === QUOTA_OUT) {
    markQuotaOut(grant.uid, gateway, agentId);
    await recycle(core, grant, gateway, [agentId]);
  }
  throw e;
};

// 派前预检 (#1266): 只查选中的这一个账号, 等这么久; 查不到算额度未知照常派 (列表里已写未知), 不为它多等
const PRECHECK_MS = 6_000;
export const quotaOutText = (name: string) => `${name} 额度用完 (派前预检), 已移出可派名单, 换一位`;

/** 派活接人前预检: 记过额度用完, 或单查这个账号剩 0, 就按 402 走 onQuotaFail (记下, 移出待命池, 抛给调度方换人); 查不到不拦。 */
export async function precheckQuota(core: Core, grant: CtxGrant, svc: CloudAgentService, gateway: string, a: { id: string; name: string; accountId?: string }, now = Date.now()): Promise<void> {
  let out = quotaOutUntil(grant.uid, gateway, a.id, now) !== undefined;
  if (!out && a.accountId) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<undefined>((r) => (timer = setTimeout(() => r(undefined), PRECHECK_MS)));
    const q = await Promise.race([cachedAccountQuota(svc, gateway, a.accountId).then((r) => r.q), late]).catch(() => undefined);
    if (timer) clearTimeout(timer);
    const until = readingOut(q);
    if (until !== undefined) markQuotaOut(grant.uid, gateway, a.id, until ?? undefined, now);
    out = until !== undefined;
  }
  if (out) await onQuotaFail(core, grant, gateway, a.id)(new ApiFail(QUOTA_OUT, CLOUD_AGENT_CODE, quotaOutText(a.name)));
}
