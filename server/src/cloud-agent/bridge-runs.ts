import { type AgentsRun, CLOUD_AGENT_RUN_LIMIT, CLOUD_AGENT_RUN_TIMEOUT_MS, CLOUD_AGENT_RUN_WINDOW_MS, type CloudRun, type CloudRunStatus } from "@hx-aioa/protocol";
import type { Core } from "../core";
import type { Bridge } from "../ctx/store";
import { agentsTouch } from "../ctx/agents-touch";
import { eventText } from "../event-text";
import { bareId } from "./render";
import type { RunRow } from "./run-hub";
import type { CloudAgentService } from "./service";

// 桥接转发不记发送表 (#1360): 状态在 ctx_bridge, 回调对上发送, 忙碌判定, 回复查询, 回收判定都从它回落; 形状与发送表的一行相同, 读方不用分两套
export type SentLike = RunRow;
type Pending = { uid: string; agentId: string; accountId?: string; projectId?: string; text: string; at: number };

// 网关收下到 ctx_bridge 记上 mid 之间 (中间还要等一次 watch 请求) 的桥接发送, 只在内存; 回调这时到了也对得上
const PENDING_MS = 60_000;
const pending = new Map<string, Pending>();
// 停止会话 (stopProject): 桥接回合的状态不归插件改, 这里记下停的时刻, 之前发出的不再算在跑 (原来是把发送行标成中断)
const stopped = new Map<string, number>();
const key = (...p: string[]) => p.join("\n");

/** 桥接发送刚被网关收下 (session-send 里, 还没 await 别的), 先记进内存。 */
export function notePending(gateway: string, mid: string, p: Pending, now = Date.now()): void {
  for (const [k, v] of pending) if (now - v.at > PENDING_MS) pending.delete(k);
  pending.set(key(gateway, mid), p);
  agentsTouch();
}

export function noteStopped(uid: string, gateway: string, accountId: string, projectId: string, now = Date.now()): void {
  stopped.set(key(uid, gateway, accountId, projectId), now);
  agentsTouch();
}

/** 单测用: 清掉内存, 相当于 DO 被回收。 */
export function resetBridgeRuns(): void {
  pending.clear();
  stopped.clear();
}

// 原来发送行的状态: 首条回复回调前 running, 回调落定 done / error; 超过 30 分钟的 running 显示为超时
const statusOf = (b: Bridge): string => (b.state === "forwarded" || b.state === "queued" ? "running" : b.state === "failed" ? "error" : "done");

async function rowOf(core: Core, uid: string, b: Bridge): Promise<SentLike | undefined> {
  const g = core.ctx?.store.grant(b.gid);
  const t = g?.target;
  if (!g || !t || g.uid !== uid || t.gateway !== b.gateway) return undefined;
  const session = g.scope.kind === "room" ? core.ctx.store.session(g.id, b.room) : null;
  const ev = await core.store.bySeq(b.seq);
  const accountId = session?.accountId ?? t.accountId;
  const projectId = session?.projectId ?? t.projectId;
  const status = statusOf(b);
  const doneAt = status === "running" ? 0 : b.done || 0;
  const error = b.state === "failed" ? b.reason || "" : "";
  return { gateway: b.gateway, messageId: b.mid, agentId: t.agentId, agentName: g.name, ...(accountId ? { accountId } : {}), ...(projectId ? { projectId } : {}), text: ev && !ev.deleted ? eventText(ev) : "", at: b.at, status, ...(doneAt ? { doneAt } : {}), ...(error ? { error } : {}) };
}

/** 计量 (#1639): 这次调用之后的读写归桥接回合的令牌; 令牌名取内存缓存, 不读库。 */
export function meterAsGrant(core: Core, gid: string): void {
  core.meter?.as(`ctx:${gid}`, core.ctx?.store.grant(gid)?.name);
}

/** 回调的 replyTo (或 ctx.dispatch.reply 的 messageId) 对上一次桥接转发: 原样找, 找不到去掉来源前缀再找; 回调体带的账号与对话优先。 */
export async function bridgedSent(core: Core, uid: string, gateway: string, messageId: string, scope: { accountId?: string; projectId?: string } = {}): Promise<SentLike | undefined> {
  if (!messageId || !core.ctx) return undefined;
  for (const mid of bareId(messageId) !== messageId ? [messageId, bareId(messageId)] : [messageId]) {
    const b = core.ctx.store.bridgeByMid(gateway, mid);
    if (b) meterAsGrant(core, b.gid);
    const row = b ? await rowOf(core, uid, b) : undefined;
    if (row) return { ...row, ...(scope.accountId && scope.projectId ? { accountId: scope.accountId, projectId: scope.projectId } : {}) };
    const p = pending.get(key(gateway, mid));
    const accountId = scope.accountId ?? p?.accountId;
    const projectId = scope.projectId ?? p?.projectId;
    if (p && p.uid === uid) return { gateway, messageId: mid, agentId: p.agentId, ...(accountId ? { accountId } : {}), ...(projectId ? { projectId } : {}), text: p.text, at: p.at, status: "running" };
  }
  return undefined;
}

/** 这个网关上颁发人此刻在跑的桥接发送 (原来是发送表里 running 且没超时的那几行); until 是它还算在跑的最后一刻 (人员池读副本按它过期, #1803)。 */
export async function bridgedRuns(core: Core, uid: string, gateway: string, now = Date.now()): Promise<{ agentId: string; accountId?: string; projectId?: string; until: number }[]> {
  if (!core.ctx) return [];
  const out: { agentId: string; accountId?: string; projectId?: string; until: number }[] = [];
  const seen = new Set<string>();
  for (const b of core.ctx.store.openTurns()) {
    if (b.gateway !== gateway || b.state !== "forwarded" || !b.mid || now - b.at > CLOUD_AGENT_RUN_TIMEOUT_MS) continue;
    const r = await rowOf(core, uid, b);
    if (!r) continue;
    if (r.accountId && r.projectId && (stopped.get(key(uid, gateway, r.accountId, r.projectId)) ?? 0) >= b.at) continue;
    seen.add(b.mid);
    out.push({ agentId: r.agentId, ...(r.accountId ? { accountId: r.accountId } : {}), ...(r.projectId ? { projectId: r.projectId } : {}), until: b.at + CLOUD_AGENT_RUN_TIMEOUT_MS });
  }
  for (const [k, p] of pending) {
    const [gw, mid] = k.split("\n");
    if (gw !== gateway || p.uid !== uid || seen.has(mid!) || now - p.at > PENDING_MS) continue;
    // ctx_bridge 已记上这个 mid: 以它为准 (上面按状态算过), 内存这笔作废
    if (core.ctx.store.bridgeByMid(gateway, mid!)) {
      pending.delete(k);
      continue;
    }
    out.push({ agentId: p.agentId, ...(p.accountId ? { accountId: p.accountId } : {}), ...(p.projectId ? { projectId: p.projectId } : {}), until: p.at + PENDING_MS });
  }
  return out;
}

/** 经本服务发给它的活还在跑的 (发送表没超时的 running 加桥接等回调的, 每条带算在跑的最后一刻): 网关快照只在它的桌面界面开着时才报忙, 人员池据此兜底。 */
export async function runsOf(core: Core, svc: CloudAgentService, gateway: string, now = Date.now()): Promise<AgentsRun[]> {
  const own = (await svc.runs(gateway, now)).flatMap((r) => (r.status === "running" ? [{ ...(r.agentId ? { agentId: r.agentId } : {}), ...(r.accountId ? { accountId: r.accountId } : {}), until: r.at + CLOUD_AGENT_RUN_TIMEOUT_MS }] : []));
  return [...own, ...(await bridgedRuns(core, svc.uid, gateway, now))];
}

export const bridgedRunning = async (core: Core, uid: string, gateway: string, now = Date.now()): Promise<{ agentId: string; accountId?: string; projectId?: string }[]> => (await bridgedRuns(core, uid, gateway, now)).map(({ until: _, ...r }) => r);

/** 插件面板的发送记录 (GET runs): 发送表里的 (人手发的, 直连派活) 加上同窗口里的桥接转发, 新的在前, 条数上限同发送表。 */
export async function withBridged(core: Core, svc: CloudAgentService, gateway: string, now = Date.now()): Promise<CloudRun[]> {
  const own = await svc.runs(gateway, now);
  if (!core.ctx) return own;
  const have = new Set(own.map((r) => r.messageId));
  const rows = await Promise.all(core.ctx.store.bridgesOn(gateway, now - CLOUD_AGENT_RUN_WINDOW_MS, CLOUD_AGENT_RUN_LIMIT).map((b) => (have.has(b.mid) ? undefined : rowOf(core, svc.uid, b))));
  const extra = rows.flatMap((r) => {
    if (!r) return [];
    const status = (r.status === "running" && now - r.at > CLOUD_AGENT_RUN_TIMEOUT_MS ? "timeout" : r.status) as CloudRunStatus;
    return [{ messageId: r.messageId, ...(r.accountId ? { accountId: r.accountId } : {}), ...(r.projectId ? { projectId: r.projectId } : {}), agentId: r.agentId, text: r.text, at: r.at, status, ...(r.doneAt ? { doneAt: r.doneAt } : {}), ...(r.error ? { error: r.error } : {}) }];
  });
  return [...own, ...extra].sort((a, b) => b.at - a.at).slice(0, CLOUD_AGENT_RUN_LIMIT);
}
