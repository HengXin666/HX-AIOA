import { CLOUD_AGENT_RUN_LIMIT, CLOUD_AGENT_RUN_TIMEOUT_MS, type CloudRun, type CloudRunStatus } from "./plugin-cloud-agent-account";
import { isCloudAgentRef, type CloudAgentStreamEvent } from "./plugin-cloud-agent";

// 主人写直连后的 "进行中" (#1737 v2 P3): 发送不再经 CF 登记, 客户端本机记一份, 由直连事件流推导落定;
// 服务端 runs 只在打开, 手动刷新, 事件流断开, 或桥接行对上时取, 事件流连着时不再 30 秒轮询。两端 (Web core/ca-runs.ts, 安卓 CaRuns.kt) 同一套规则

/** 页面隐藏 / 应用退后台时把还在跑的直连发送交给服务端登记 (POST .../gateways/{id}/runs), 回调照旧提醒; 一次最多这么多条。 */
export const CLOUD_AGENT_RUNS_REGISTER_MAX = 20;
export type CloudRunIn = { messageId: string; accountId?: string; projectId?: string; agentId?: string; text: string; at?: number };
export type CloudRunsIn = { runs: CloudRunIn[] };
const TEXT_MAX = 80;

/** 刚发出的一条 (直连发送成功拿到 messageId): 放最前, 同 messageId 只留一条, 最多 CLOUD_AGENT_RUN_LIMIT 条。 */
export function runsSent(list: readonly CloudRun[], run: Omit<CloudRun, "status">): CloudRun[] {
  const row: CloudRun = { ...run, text: run.text.slice(0, TEXT_MAX), status: "running" };
  return [row, ...list.filter((r) => r.messageId !== run.messageId)].slice(0, CLOUD_AGENT_RUN_LIMIT);
}

/** 这个账号 (给了会话就只这个会话) 还在跑的发送全部落定成 status。 */
export function runsSettle(list: readonly CloudRun[], accountId: string, projectId: string | undefined, status: CloudRunStatus, now: number): CloudRun[] {
  let hit = false;
  const out = list.map((r) => {
    if (r.status !== "running" || r.accountId !== accountId || (projectId && r.projectId && r.projectId !== projectId)) return r;
    hit = true;
    return { ...r, status, doneAt: now };
  });
  return hit ? out : (list as CloudRun[]);
}

/** 发出超过 CLOUD_AGENT_RUN_TIMEOUT_MS 还没落定的记成超时。 */
export function runsExpire(list: readonly CloudRun[], now: number): CloudRun[] {
  const late = (r: CloudRun) => r.status === "running" && now - r.at >= CLOUD_AGENT_RUN_TIMEOUT_MS;
  return list.some(late) ? list.map((r) => (late(r) ? { ...r, status: "timeout" as const, doneAt: now } : r)) : (list as CloudRun[]);
}

/** 事件流的一帧: Agent 的整条消息或逐字最后一帧落定那个账号 / 会话的发送 (accountOf 按 agentId 找账号)。 */
export function runsOnEvent(list: readonly CloudRun[], e: CloudAgentStreamEvent, accountOf: (agentId: string) => string | undefined, now: number): CloudRun[] {
  const done = (e.type === "message" && e.role !== "user") || (e.type === "delta" && e.done === true);
  if (!done) return list as CloudRun[];
  const accountId = e.accountId || accountOf(e.agentId);
  return accountId ? runsSettle(list, accountId, e.projectId, "done", now) : (list as CloudRun[]);
}

/** 本机的与服务端的 (桥接行, 回调写回的) 合并: 同 messageId 落定的优先, 都落定或都在跑取服务端的; 按发出时间新的在前。 */
export function runsMerge(local: readonly CloudRun[], server: readonly CloudRun[]): CloudRun[] {
  const by = new Map<string, CloudRun>();
  for (const r of local) by.set(r.messageId, r);
  for (const r of server) {
    const l = by.get(r.messageId);
    by.set(r.messageId, l && l.status !== "running" && r.status === "running" ? l : r);
  }
  return [...by.values()].sort((a, b) => b.at - a.at).slice(0, CLOUD_AGENT_RUN_LIMIT);
}

/** 还在跑的直连发送, 交给服务端登记用 (最多 CLOUD_AGENT_RUNS_REGISTER_MAX 条)。 */
export const runsToRegister = (list: readonly CloudRun[]): CloudRunIn[] =>
  list
    .filter((r) => r.status === "running")
    .slice(0, CLOUD_AGENT_RUNS_REGISTER_MAX)
    .map((r) => ({ messageId: r.messageId, text: r.text, at: r.at, ...(r.accountId ? { accountId: r.accountId } : {}), ...(r.projectId ? { projectId: r.projectId } : {}), ...(r.agentId ? { agentId: r.agentId } : {}) }));

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const optRef = (v: unknown): string | undefined | false => (v === undefined || v === "" ? undefined : isCloudAgentRef(v) ? v : false);

/** POST .../gateways/{id}/runs 的入参: {runs: [{messageId, accountId?, projectId?, agentId?, text}]}, 1 到 CLOUD_AGENT_RUNS_REGISTER_MAX 条。 */
export function parseCloudAgentRunsIn(raw: unknown): CloudRunsIn | string {
  if (!isObj(raw) || !Array.isArray(raw.runs)) return "要给 runs 数组";
  if (!raw.runs.length || raw.runs.length > CLOUD_AGENT_RUNS_REGISTER_MAX) return `runs 要 1 到 ${CLOUD_AGENT_RUNS_REGISTER_MAX} 条`;
  const runs: CloudRunIn[] = [];
  for (const r of raw.runs) {
    if (!isObj(r) || !isCloudAgentRef(r.messageId)) return "messageId 不合法";
    const [accountId, projectId, agentId] = [optRef(r.accountId), optRef(r.projectId), optRef(r.agentId)];
    if (accountId === false || projectId === false || agentId === false) return "accountId / projectId / agentId 不合法";
    const text = typeof r.text === "string" ? r.text.slice(0, TEXT_MAX) : "";
    runs.push({ messageId: r.messageId, text, ...(accountId ? { accountId } : {}), ...(projectId ? { projectId } : {}), ...(agentId ? { agentId } : {}), ...(typeof r.at === "number" && Number.isFinite(r.at) ? { at: r.at } : {}) });
  }
  return { runs };
}
