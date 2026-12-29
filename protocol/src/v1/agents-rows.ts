// 人员池一行怎么拼 (#1803 由服务端移来): 主 DO 的 ctx.dispatch.agents core 与 CLI 读副本合成用同一份, 回应逐字一致
import { bridgeBusy, type CtxAgentBridge } from "./agent-pool";
import { quotaErrorLike, QUOTA_LOW_PERCENT, QUOTA_OUT_PERCENT } from "./agent-quota";
import { CTX_DISPATCH_NO_PLATFORM, CTX_QUOTA_OUT_HOLD_MS, CTX_QUOTA_OUT_LEAF, type CtxBridgeRow, type CtxGatewayAgent, type CtxGrant, type CtxQuotaMeter } from "./ctx";
import { ctxBridgeState, type CtxBridgeInfo, type CtxBridges } from "./ctx-bridges";
import type { CtxGrantSwap } from "./agent-swap";
import type { CtxAgentRefused } from "./dispatch-fail";
import { wsBlockOf } from "./ws-ready";
import { ctxTurnOf } from "./ctx-turn";
import { cloudAgentBusy, isLocalLockedAgent } from "./cloud-agent-shape";
import { CLOUD_AGENT_ROOT_GROUPS, type CloudAgentWorkspace, type CloudQuotaAccount } from "./plugin-cloud-agent";
import { cloudQuotaLeft } from "./plugin-cloud-agent-account";

type Groups = CloudAgentWorkspace["groups"];
export type AgentsGroup = { gateway: string; id: string; name: string; parentId?: string; count: number };
const FULL = 100;
const [ATTACHED_ROOT, , IDLE_ROOT] = CLOUD_AGENT_ROOT_GROUPS;
const norm = (v: string) => v.trim().toLowerCase();
export const QUOTA_PENDING = "额度还在取 (网关 /quota 慢), 稍后再查";
export const agentKey = (gateway: string, agentId: string) => `${gateway}\u0000${agentId}`;

/** 分组的全路径名 (一级/二级/三级), 断链或成环时停在已走到的那段。 */
export function groupPath(groups: Groups, id: string): string[] {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const names: string[] = [];
  const seen = new Set<string>();
  for (let g = byId.get(id); g && !seen.has(g.id); g = g.parentId ? byId.get(g.parentId) : undefined) {
    seen.add(g.id);
    names.unshift(g.name);
  }
  return names;
}

/** --group 的写法 (#906): 分组 id, 单个名字, 或 A/B 路径 (从一级写起, 也可只写末几级); 不分大小写。 */
export function matchGroups(groups: Groups, q: string): string[] {
  const parts = q.split("/").map(norm).filter(Boolean);
  if (!parts.length) return [];
  return groups.filter((g) => g.id === q.trim() || groupPath(groups, g.id).map(norm).slice(-parts.length).join("/") === parts.join("/")).map((g) => g.id);
}

/** 命中的分组连同所有子孙分组。 */
function withChildren(groups: Groups, ids: string[]): Set<string> {
  const out = new Set(ids);
  for (let grew = true; grew; ) {
    grew = false;
    for (const g of groups) if (g.parentId && out.has(g.parentId) && !out.has(g.id)) grew = !!out.add(g.id);
  }
  return out;
}

export const platformLabel = (p: string | undefined) => (p ? p[0]!.toUpperCase() + p.slice(1) : CTX_DISPATCH_NO_PLATFORM);
const platformOfAccount = (ws: CloudAgentWorkspace, accountId: string): string | undefined => ws.accounts.find((x) => x.id === accountId)?.platform;

/** 在跑的发送 (发送表 running 与桥接等回调的): until 是它还算在跑的最后一刻 (毫秒, 含)。 */
export type AgentsRun = { agentId?: string; accountId?: string; until: number };
export const runningSet = (runs: readonly AgentsRun[], now: number): Set<string> => new Set(runs.filter((r) => now <= r.until).flatMap((r) => [r.agentId ?? "", r.accountId ?? ""]).filter(Boolean));

/** 一个网关的 Agent 行 (带分组名与忙闲); group 给了只留这一组 (名或 id, 不分大小写)。 */
export function gatewayRowsOf(gw: { id: string; name: string }, ws: CloudAgentWorkspace, running: ReadonlySet<string>, group?: string, platform?: string, now = Date.now()): { rows: CtxGatewayAgent[]; groups: AgentsGroup[] } {
  const names = new Map(ws.groups.map((g) => [g.id, g.name]));
  const want = group ? withChildren(ws.groups, matchGroups(ws.groups, group)) : null;
  const rows = ws.agents
    .filter((a) => (!want || want.has(a.groupId)) && (!platform || norm(platformOfAccount(ws, a.accountId) ?? "") === norm(platform)))
    .map((a): CtxGatewayAgent => {
      const live = cloudAgentBusy(a, now);
      const run = running.has(a.id) || (!!a.accountId && running.has(a.accountId));
      const attached = groupPath(ws.groups, a.groupId)[0] === ATTACHED_ROOT.name;
      const localOnly = isLocalLockedAgent(ws, a);
      const plat = platformOfAccount(ws, a.accountId);
      return { gateway: gw.id, gatewayName: gw.name, agentId: a.id, name: a.name, ...(a.accountId ? { accountId: a.accountId } : {}), ...(plat ? { platform: plat } : {}), ...(a.groupId ? { groupId: a.groupId } : {}), ...(names.get(a.groupId) ? { group: names.get(a.groupId) } : {}), busy: live || run, ...(live ? { busySource: "gateway" as const } : run ? { busySource: "run" as const } : {}), ...(a.activity ? { activity: a.activity } : {}), ...(live && a.lastActivityAt ? { activityAt: a.lastActivityAt } : {}), ...(attached ? { attached } : {}), ...(localOnly ? { localOnly } : {}) };
    });
  const groups = ws.groups.map((g) => ({ gateway: gw.id, id: g.id, name: g.name, ...(g.parentId ? { parentId: g.parentId } : {}), count: ws.agents.filter((a) => a.groupId === g.id).length }));
  return { rows, groups };
}

/** 桥接令牌合成人员池要的那几样: 报到, 送达, 最近使用, 所在群与议题, 最近一回合。 */
export type AgentsBridgeGrant = { id: string; name: string; gateway: string; agentId: string; room: string; topic?: number; joined?: number; delivered?: number; used?: number; expires: number; wsBlock?: string; wsFailed?: true; autoSwap?: { at: number; why: string }; last: CtxBridgeRow | null };

/** 工作区判据 (#2024) 折成合成要的两样: 不通的原因, 和它是不是自检真没过。 */
function wsOf(g: Pick<CtxGrant, "workspace" | "wsCheck">): { wsBlock?: string; wsFailed?: true } {
  const wsBlock = wsBlockOf(g);
  return wsBlock ? { wsBlock, ...(g.wsCheck && !g.wsCheck.ok ? { wsFailed: true as const } : {}) } : {};
}

/** 人员池合成要的令牌字段 (主 DO 与读副本镜像同一份); 要有接入目标且是单群范围。 */
export function bridgeGrantOf(g: CtxGrant & CtxGrantSwap, last: CtxBridgeRow | null): AgentsBridgeGrant {
  const s = g.scope as Extract<CtxGrant["scope"], { kind: "room" }>;
  return { id: g.id, name: g.name, gateway: g.target!.gateway, agentId: g.target!.agentId, room: s.channel, ...(s.topic ? { topic: s.topic } : {}), ...(g.joined ? { joined: g.joined } : {}), ...(g.delivered ? { delivered: g.delivered } : {}), ...(g.used ? { used: g.used } : {}), expires: g.expires, ...wsOf(g), ...(g.autoSwap ? { autoSwap: g.autoSwap } : {}), last };
}

/** GET /ctx/bridges 的回应 (#2014): 主 DO 与读副本 (人员池镜像的 bridges) 同一份; 过期的不列, 按最后活动倒序。 */
export function ctxBridgesOf(list: readonly AgentsBridgeGrant[], now: number): CtxBridges {
  const bridges = list.filter((g) => g.expires > now).map((g): CtxBridgeInfo => {
    const l = g.last as (CtxBridgeRow & { seq?: number }) | null;
    const { state, reason } = ctxBridgeState(g, l, now);
    const lastActive = Math.max(g.used ?? 0, g.joined ?? 0, g.delivered ?? 0, l?.at ?? 0, l?.done ?? 0);
    return { id: g.id, name: g.name, gateway: g.gateway, agentId: g.agentId, room: g.room, ...(g.topic ? { topic: g.topic } : {}), state, ...(reason ? { reason } : {}), ...(l ? { task: { seq: l.seq ?? 0, at: l.at }, turn: ctxTurnOf(l, {}, now) } : {}), lastActive, expires: g.expires, ...(g.wsBlock ? { wsBlock: g.wsBlock } : {}) };
  });
  bridges.sort((a, b) => b.lastActive - a.lastActive);
  return { bridges, now };
}

/** 一把桥接令牌此刻的状态 (人员池的 bridge 字段)。 */
export function agentBridgeOf(g: Omit<AgentsBridgeGrant, "gateway" | "agentId" | "expires">, now: number): CtxAgentBridge {
  const l = g.last;
  const { state, reason } = ctxBridgeState(g, l, now);
  const lastActive = Math.max(g.used ?? 0, g.joined ?? 0, g.delivered ?? 0, l?.at ?? 0, l?.done ?? 0);
  return { id: g.id, name: g.name, room: g.room, ...(g.topic ? { topic: g.topic } : {}), state, ...(reason ? { reason } : {}), lastActive, ...(g.wsBlock ? { wsBlock: g.wsBlock } : {}) };
}

/** 同一 Agent 多把令牌时: 在跑的优先, 其次最近活动的。 */
export const betterBridge = (x: CtxAgentBridge, y: CtxAgentBridge | undefined): boolean => !y || (bridgeBusy(x) && !bridgeBusy(y)) || (bridgeBusy(x) === bridgeBusy(y) && x.lastActive > y.lastActive);

/** agents 行加 bridge 与拒接; 桥接在跑或待报到算忙, 上一回合因额度失败当额度用完。 */
export function withBridgesOf(rows: CtxGatewayAgent[], bridges: ReadonlyMap<string, CtxAgentBridge>, refused: (gateway: string, agentId: string) => CtxAgentRefused | undefined): void {
  for (const a of rows) {
    const r = refused(a.gateway, a.agentId);
    if (r) a.refused = r;
    const b = bridges.get(agentKey(a.gateway, a.agentId));
    if (!b) continue;
    a.bridge = b;
    if (bridgeBusy(b) && !a.busy) Object.assign(a, { busy: true, busySource: "bridge" as const });
    if (b.state === "error" && quotaErrorLike(b.reason ?? "")) a.quotaOut = true;
  }
}

function meters(q: CloudQuotaAccount): CtxQuotaMeter[] {
  return q.meters.map((m) => ({ label: m.label, used: m.unit === "percent" ? (m.percent ?? m.used) : m.used, limit: m.unit === "percent" ? FULL : m.limit, unit: m.unit }));
}

/** 行上填额度 (剩余, 满额, 读数, 出错)。 */
export function withAgentQuota(a: CtxGatewayAgent, q: CloudQuotaAccount | undefined): void {
  if (!q) return;
  if (q.error) a.quotaError = q.error;
  const left = cloudQuotaLeft(q);
  if (left === undefined) return;
  a.quotaLeft = left;
  a.quotaFull = left >= FULL;
  a.quotaMeters = meters(q);
}

/** 读数用完 (剩 0) 时那几项里最晚的恢复时刻; 没用完或读不出给 undefined, 用完但没给时刻给 null。 */
export function readingOut(q: CloudQuotaAccount | undefined): number | null | undefined {
  if (!q || cloudQuotaLeft(q) !== 0) return undefined;
  const at = q.meters.filter((m) => (m.unit === "percent" ? (m.percent ?? m.used) >= 100 : m.limit > 0 && m.used >= m.limit)).flatMap((m) => (m.resetAt ? [m.resetAt] : []));
  return at.length ? Math.max(...at) : null;
}

/** 给一个网关的列表行标 quotaOut / quotaResetAt (402 记号, 或这次读数剩 0); 返回要移出待命池的: 标了, 不忙, 还不在 额度用完 下的。 */
export function markRowsOf(rows: CtxGatewayAgent[], quotas: ReadonlyMap<string, CloudQuotaAccount>, marked: (gateway: string, agentId: string) => number | undefined, now: number): string[] {
  const out: string[] = [];
  for (const a of rows) {
    const read = a.accountId ? readingOut(quotas.get(a.accountId)) : undefined;
    const until = marked(a.gateway, a.agentId) ?? (read === undefined ? undefined : (read ?? now + CTX_QUOTA_OUT_HOLD_MS));
    if (until === undefined) continue;
    a.quotaOut = true;
    a.quotaResetAt = until;
    if (!a.busy && a.group !== CTX_QUOTA_OUT_LEAF) out.push(a.agentId);
  }
  return out;
}

/** 移出待命池提交过的 Agent 这么久内不再重移 (#2009): 网关收了提交仍留原组时, 不再每次带额度查都重写整份分组, 读副本也不再为它回落 */
export const CTX_RECYCLE_RETRY_MS = 1_800_000;

/** 移出待命池要移的这一个: 在 want 里, 不忙, 没有有效桥接指着, 不在跑, 近期没提交过 (held, #2009), 在 AIOA使用中 或 未使用 下且还不在 未使用/<平台>/额度用完; 给它的平台名, 不移给 undefined。 */
export function recycleFree(ws: CloudAgentWorkspace, groups: Groups, a: CloudAgentWorkspace["agents"][number], want: ReadonlySet<string>, bridged: ReadonlySet<string>, running: readonly { agentId?: string; accountId?: string }[], held: ReadonlySet<string> = new Set()): string | undefined {
  if (!want.has(a.id) || held.has(a.id) || bridged.has(a.id) || cloudAgentBusy(a) || running.some((r) => r.agentId === a.id || (!!a.accountId && r.accountId === a.accountId))) return undefined;
  const path = groupPath(groups, a.groupId);
  const platform = platformLabel(ws.accounts.find((x) => x.id === a.accountId)?.platform);
  if (path[0] !== ATTACHED_ROOT.name && path[0] !== IDLE_ROOT.name) return undefined;
  return path.join("/") === [IDLE_ROOT.name, platform, CTX_QUOTA_OUT_LEAF].join("/") ? undefined : platform;
}

/** 读数落在哪一档 (线下, 预警, 用完)。 */
export const quotaBand = (percent: number) => (percent >= QUOTA_OUT_PERCENT ? 2 : percent >= QUOTA_LOW_PERCENT ? 1 : 0);
