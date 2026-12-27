import { CAP_AGENT_GATEWAY, CLOUD_AGENT_CODE, CLOUD_AGENT_ROOT_GROUPS, CTX_QUOTA_OUT_HOLD_MS, CTX_QUOTA_OUT_LEAF, CTX_RECYCLE_RETRY_MS, markRowsOf, readingOut, recycleFree, type CloudAgentGroupPatch, type CloudAgentWorkspace, type CloudQuotaAccount, type CtxGatewayAgent, type CtxGrant } from "@hx-aioa/protocol";
import { cachedAccountQuota } from "../cloud-agent/account-ops";
import { knownQuota } from "../cloud-agent/quota-known";
import { bridgedRunning } from "../cloud-agent/bridge-runs";
import type { CloudAgentHub } from "../cloud-agent/plugin";
import { capOn } from "../plugins/caps";
import type { CloudAgentService } from "../cloud-agent/service";
import type { Core } from "../core";
import { ApiFail } from "../http";
import { type GrantPoints } from "./grant-points";
import { aop } from "../aop/run";
import { agentsTouch } from "./agents-touch";

// 额度用完的记号与移出待命池 (#1158 P3): 读数剩 0 或派活收到 402 的 Agent 标 quotaOut, 不忙且没有有效桥接的移到 未使用/<平台>/额度用完
// 记号只放内存 (同 quota-watch.ts 的 lastLeft): 全站一个 Hub DO, 换实例丢了, 下一次带额度查列表时读数补上
const QUOTA_OUT = 402;
const BRIDGE_KIND = "cloud-user";
const IDLE_ROOT = CLOUD_AGENT_ROOT_GROUPS[2];

// 颁发人 + 网关 + agentId → 恢复时刻 (毫秒)
const marks = new Map<string, number>();
const keyOf = (uid: string, gateway: string, agentId: string) => `${uid}\n${gateway}\n${agentId}`;

// 移出待命池提交过的 (#2009): 颁发人 + 网关 + agentId → 到这一刻前不重移; 网关收了不保留或一直报 rev 落后时不再每次重写整份分组
const recycled = new Map<string, number>();

/** 颁发人近期提交过移出待命池的 (人员池镜像, 读副本据此不回落)。 */
export const recycledOf = (uid: string, now = Date.now()): { gateway: string; agentId: string; until: number }[] =>
  [...recycled].flatMap(([k, until]) => {
    const [u, gateway, agentId] = k.split("\n");
    return u === uid && until > now ? [{ gateway: gateway!, agentId: agentId!, until }] : [];
  });

/** 测试用: 清空移出待命池的提交记录。 */
export const resetRecycled = (): void => recycled.clear();

const heldOf = (uid: string, gateway: string, now: number): Set<string> => new Set(recycledOf(uid, now).filter((x) => x.gateway === gateway).map((x) => x.agentId));

/** 记一次额度用完; until 不给按 CTX_QUOTA_OUT_HOLD_MS 算。 */
export function markQuotaOut(uid: string, gateway: string, agentId: string, until?: number, now = Date.now()): void {
  marks.set(keyOf(uid, gateway, agentId), until && until > now ? until : now + CTX_QUOTA_OUT_HOLD_MS);
  agentsTouch();
}

/** 颁发人还没到恢复时刻的记号 (人员池镜像, #1803)。 */
export const marksOf = (uid: string, now = Date.now()): { gateway: string; agentId: string; until: number }[] =>
  [...marks].flatMap(([k, until]) => {
    const [u, gateway, agentId] = k.split("\n");
    return u === uid && until > now ? [{ gateway: gateway!, agentId: agentId!, until }] : [];
  });

/** 还没到恢复时刻的记号; 到点的顺手删掉。 */
export function quotaOutUntil(uid: string, gateway: string, agentId: string, now = Date.now()): number | undefined {
  const k = keyOf(uid, gateway, agentId);
  const until = marks.get(k);
  if (until === undefined) return undefined;
  if (until > now) return until;
  marks.delete(k);
  return undefined;
}

/** 给一个网关的列表行标 quotaOut / quotaResetAt (402 记号, 或这次读数剩 0); 返回要移出待命池的 (已移过的不再触发, 不多读不多写)。 */
export function markRows(uid: string, rows: CtxGatewayAgent[], quotas: Map<string, CloudQuotaAccount>, now = Date.now()): string[] {
  return markRowsOf(rows, quotas, (gw, id) => quotaOutUntil(uid, gw, id, now), now);
}

export { readingOut };

type P<K extends keyof GrantPoints> = GrantPoints[K];
type Groups = CloudAgentWorkspace["groups"];

/**
 * ctx.dispatch.recycle 的 core: agentIds 里不忙, 没有有效桥接令牌指着, 在 AIOA使用中 或 未使用 下 (人手放到别处的不碰),
 * 还不在 未使用/<平台>/额度用完 的, 一次 updateWorkspace 移过去 (缺的分组现建, 名字不动); 返回移了的。
 */
export const recycleCore =
  (core: Core) =>
  async ({ grant, gateway, agentIds }: P<"ctx.dispatch.recycle">["in"]): Promise<P<"ctx.dispatch.recycle">["out"]> => {
    const now = Date.now();
    const held = heldOf(grant.uid, gateway, now);
    const ids = agentIds.filter((id) => !held.has(id));
    const hub = ids.length ? capOn<CloudAgentHub>(core, CAP_AGENT_GATEWAY, grant.uid) : undefined;
    if (!hub) return { moved: [] };
    // 判过就记下 (移没移成都记): 网关收下不保留, 一直报 rev 落后, 或这次在跑不移时, 30 分钟内不再为它查网关重提, 读副本同判不回落
    for (const [k, until] of recycled) if (until <= now) recycled.delete(k);
    for (const id of ids) recycled.set(keyOf(grant.uid, gateway, id), now + CTX_RECYCLE_RETRY_MS);
    agentsTouch();
    const { placePatch } = await import("../cloud-agent/workspace");
    const { newGroupId } = await import("./dispatch");
    const svc = hub.of(grant.uid);
    const bridged = new Set(core.ctx.store.grants(grant.uid).flatMap((g) => (g.kind === BRIDGE_KIND && g.expires > now && g.target?.gateway === gateway && g.target.agentId ? [g.target.agentId] : [])));
    // 桥接转发不在发送表 (#1360): 在跑的并上 ctx_bridge 里等回调的
    const running = [...(await svc.runs(gateway)).filter((r) => r.status === "running"), ...await bridgedRunning(core, grant.uid, gateway, now)];
    const want = new Set(ids);
    const free = (c: CloudAgentWorkspace, groups: Groups, a: CloudAgentWorkspace["agents"][number]): string | undefined => recycleFree(c, groups, a, want, bridged, running);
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

/** 单查一个账号 (缓存优先), 最多等 PRECHECK_MS; 查不到给 undefined。 */
async function freshReading(svc: CloudAgentService, gateway: string, accountId: string): Promise<CloudQuotaAccount | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((r) => (timer = setTimeout(() => r(undefined), PRECHECK_MS)));
  const q = await Promise.race([cachedAccountQuota(svc, gateway, accountId).then((r) => r.q), late]).catch(() => undefined);
  if (timer) clearTimeout(timer);
  return q;
}

/** 议题里已有的人的额度读数 (#1929): 先读人员池读数簿 (同人员池口径, 不打网关), 没有再单查。 */
export async function accountReading(svc: CloudAgentService, gateway: string, accountId: string | undefined): Promise<CloudQuotaAccount | undefined> {
  if (!accountId) return undefined;
  return knownQuota(svc.uid, gateway, accountId) ?? freshReading(svc, gateway, accountId);
}

/** 派活接人前预检: 记过额度用完, 或单查这个账号剩 0, 就按 402 走 onQuotaFail (记下, 移出待命池, 抛给调度方换人); 查不到不拦。返回读数 (auto 再按 pickBlock 核, #1929)。 */
export async function precheckQuota(core: Core, grant: CtxGrant, svc: CloudAgentService, gateway: string, a: { id: string; name: string; accountId?: string }, now = Date.now()): Promise<CloudQuotaAccount | undefined> {
  let out = quotaOutUntil(grant.uid, gateway, a.id, now) !== undefined;
  const q = out || !a.accountId ? undefined : await freshReading(svc, gateway, a.accountId);
  if (!out) {
    const until = readingOut(q);
    if (until !== undefined) markQuotaOut(grant.uid, gateway, a.id, until ?? undefined, now);
    out = until !== undefined;
  }
  if (out) await onQuotaFail(core, grant, gateway, a.id)(new ApiFail(QUOTA_OUT, CLOUD_AGENT_CODE, quotaOutText(a.name)));
  return q;
}
