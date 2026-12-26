// 人员池读副本 (#1803): 主 DO 把颁发人的调度状态镜像推给 hxoad, hxoad 照 Worker 的方式直取网关 /workspace /quota;
// CLI 拿到这两样用与主 DO 同一份拼行代码合成 GET /ctx/agents 的回应。要动主 DO 状态的 (移出待命池, 补额度, 预警换档) 或任何一处取不全, 回落 CF 原路。
import { dispatchPickCore } from "./agent-pick";
import { quotaReading } from "./agent-quota";
import { agentBridgeOf, agentKey, betterBridge, gatewayRowsOf, markRowsOf, QUOTA_PENDING, quotaBand, recycleFree, runningSet, withAgentQuota, withBridgesOf, type AgentsBridgeGrant, type AgentsGroup, type AgentsRun } from "./agents-rows";
import { normalizeQuotaReport, normalizeWorkspace } from "./cloud-agent-shape";
import type { CtxAgents, CtxGatewayAgent } from "./ctx";
import type { CtxAgentBridge } from "./agent-pool";
import type { CtxAgentRefused, DispatchFailKind } from "./dispatch-fail";
import type { CloudQuotaAccount } from "./plugin-cloud-agent";

// 网关没有整份 GET /quota 时才逐个账号查, 超过这么多个不查 (主 DO 同值)
export const QUOTA_FANOUT_MAX = 20;
// 账号最近可信额度留多久 (主 DO quota-known 同值)
export const QUOTA_KNOWN_MS = 6 * 3_600_000;
const FULL = 100;

/** 主 DO 推给读副本的颁发人调度状态; 时间相关的都带时刻, 合成时按此刻判。 */
export type AgentsMirror = {
  gateways: { id: string; name: string }[];
  bridges: AgentsBridgeGrant[];
  // 有效桥接令牌指着的 Agent (不论范围; 移出待命池跳过它们)
  targets: { gateway: string; agentId: string; expires: number }[];
  refused: { gateway: string; agentId: string; r: CtxAgentRefused }[];
  runs: Record<string, AgentsRun[]>;
  marks: { gateway: string; agentId: string; until: number }[];
  known: { gateway: string; q: CloudQuotaAccount; at: number }[];
  // 额度预警 (quotaSeen) 要看的: 接在这个账号上的单群令牌 (settled: 它的越线状态在内存) 与账号上次读数剩余
  watch: { gateway: string; accountId: string; expires: number; settled: boolean }[];
  left: { gateway: string; accountId: string; left: number }[];
  fails: Record<DispatchFailKind, number>;
  // ctx.dispatch.agents / pick / recycle 对这把令牌只有 core
  core: boolean;
};

/** hxoad 给 CLI 的副本包: 镜像 + 每个网关这次取到的工作区与额度 (原样 JSON)。 */
export type AgentsSrcGw = { ws?: unknown; wsError?: string; quota?: unknown; quotaPending?: boolean; quotaError?: string };
export type AgentsSrc = { mirror: AgentsMirror; gw: Record<string, AgentsSrcGw> };
export type AgentsQuery = { quota: boolean; pick?: boolean; group?: string; full?: boolean; platform?: string };
export type AgentsComposed = { reply: CtxAgents } | { fallback: string };

/** 选人补额度的候选 (主 DO fillPick 同一条): 有账号, 不忙, 没用完, 没拒接, 不是本地锁定, 额度未知。 */
export const pickFillCandidate = (a: CtxGatewayAgent): a is CtxGatewayAgent & { accountId: string } => !!a.accountId && !a.busy && !a.quotaOut && !a.refused && !a.localOnly && a.quotaLeft === undefined;

/** 这份额度读数主 DO 拿到时会不会做事 (quotaSeen 判越线发预警): 有接在该账号上的单群令牌, 且档变了或它的状态不在内存。 */
export function quotaSeenNeeded(m: AgentsMirror, gateway: string, accounts: readonly CloudQuotaAccount[], now: number): boolean {
  for (const q of accounts) {
    const r = quotaReading(q);
    if (!r || !q.accountId) continue;
    const prev = m.left.find((x) => x.gateway === gateway && x.accountId === q.accountId);
    const same = prev !== undefined && quotaBand(FULL - prev.left) === quotaBand(r.percent);
    if (m.watch.some((w) => w.gateway === gateway && w.accountId === q.accountId && w.expires > now && !(same && w.settled))) return true;
  }
  return false;
}

function bridgesOf(m: AgentsMirror, now: number): Map<string, CtxAgentBridge> {
  const out = new Map<string, CtxAgentBridge>();
  for (const g of m.bridges) {
    if (g.expires <= now) continue;
    const b = agentBridgeOf(g, now);
    const k = agentKey(g.gateway, g.agentId);
    if (betterBridge(b, out.get(k))) out.set(k, b);
  }
  return out;
}

const markOf = (m: AgentsMirror, now: number) => (gateway: string, agentId: string) => {
  const until = m.marks.find((x) => x.gateway === gateway && x.agentId === agentId)?.until;
  return until !== undefined && until > now ? until : undefined;
};

/** 同主 DO 的 ctx.dispatch.agents core (+ pick 时 ctx.dispatch.pick core 与失败计数); 主 DO 这次会动状态或取数不全时给回落原因。 */
export function composeAgents(src: AgentsSrc, q: AgentsQuery, now: number): AgentsComposed {
  const m = src.mirror;
  if (!m.core) return { fallback: "aop" };
  const bridges = bridgesOf(m, now);
  const refused = (gw: string, id: string) => m.refused.find((x) => x.gateway === gw && x.agentId === id)?.r;
  const marked = markOf(m, now);
  const errors: NonNullable<CtxAgents["errors"]> = [];
  const groups: AgentsGroup[] = [];
  const lists: CtxGatewayAgent[][] = [];
  for (const gw of m.gateways) {
    const s = src.gw[gw.id];
    if (!s || s.wsError !== undefined || s.ws === undefined) return { fallback: "ws" };
    const ws = normalizeWorkspace(s.ws);
    const r = gatewayRowsOf(gw, ws, runningSet(m.runs[gw.id] ?? [], now), q.group, q.platform);
    withBridgesOf(r.rows, bridges, refused);
    groups.push(...r.groups);
    if (!q.quota && !q.full) {
      markRowsOf(r.rows, new Map(), marked, now);
      lists.push(r.rows);
      continue;
    }
    if (s.quotaError !== undefined) return { fallback: "quota" };
    const pending = s.quotaPending === true;
    if (!pending && s.quota === undefined) return { fallback: "quota" };
    const report = s.quota === undefined ? [] : normalizeQuotaReport(s.quota).accounts.filter((a) => a.accountId);
    const accounts = [...new Set(r.rows.flatMap((a) => (a.accountId ? [a.accountId] : [])))];
    // 主 DO 拿到整份为空且账号不多时逐个查 (多出网关调用与记读数), 交回主 DO
    if (!pending && !report.length && accounts.length <= QUOTA_FANOUT_MAX) return { fallback: "fanout" };
    if (quotaSeenNeeded(m, gw.id, report, now)) return { fallback: "seen" };
    const map = new Map(report.map((a) => [a.accountId, a]));
    if (pending) errors.push({ gateway: gw.id, error: QUOTA_PENDING });
    const known = (acct: string) => m.known.find((x) => x.gateway === gw.id && x.q.accountId === acct && now - x.at < QUOTA_KNOWN_MS)?.q;
    for (const a of r.rows) withAgentQuota(a, a.accountId ? (map.get(a.accountId) ?? known(a.accountId) ?? (pending ? { accountId: a.accountId, meters: [], error: QUOTA_PENDING } : undefined)) : undefined);
    const out = markRowsOf(r.rows, map, marked, now);
    if (out.length) {
      const want = new Set(out);
      const bridged = new Set(m.targets.filter((g) => g.gateway === gw.id && g.expires > now).map((g) => g.agentId));
      const running = (m.runs[gw.id] ?? []).filter((x) => now <= x.until);
      if (ws.agents.some((a) => recycleFree(ws, ws.groups, a, want, bridged, running))) return { fallback: "recycle" };
    }
    lists.push(r.rows);
  }
  const flat = lists.flat();
  if (q.pick && !dispatchPickCore(flat).pick.length && flat.some(pickFillCandidate)) return { fallback: "fill" };
  const agents = flat.filter((a) => !q.full || a.quotaFull === true);
  const reply: CtxAgents = { agents, ...(groups.length ? { groups } : {}), ...(errors.length ? { errors } : {}) };
  return { reply: q.pick ? { ...reply, ...dispatchPickCore(reply.agents), fails: m.fails } : reply };
}
