import { CLOUD_AGENT_RUN_LIMIT, CLOUD_AGENT_RUN_TIMEOUT_MS, CLOUD_AGENT_RUN_WINDOW_MS } from "@hx-aioa/protocol";
import type { Core } from "../core";
import type { Bridge } from "../ctx/store";
import { eventText } from "../event-text";
import { bareId } from "./render";
import type { CloudAgentService } from "./service";

// 桥接转发不记发送表 (#1360): 状态在 ctx_bridge, 回调对上发送, 忙碌判定, 回复查询, 回收判定都从它回落; 形状与发送表的一行相同, 读方不用分两套
export type SentLike = NonNullable<ReturnType<CloudAgentService["sentOf"]>>;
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
}

export function noteStopped(uid: string, gateway: string, accountId: string, projectId: string, now = Date.now()): void {
  stopped.set(key(uid, gateway, accountId, projectId), now);
}

/** 单测用: 清掉内存, 相当于 DO 被回收。 */
export function resetBridgeRuns(): void {
  pending.clear();
  stopped.clear();
}

// 原来发送行的状态: 首条回复回调前 running, 回调落定 done / error; 超过 30 分钟的 running 显示为超时
const statusOf = (b: Bridge): string => (b.state === "forwarded" || b.state === "queued" ? "running" : b.state === "failed" ? "error" : "done");

function rowOf(core: Core, uid: string, b: Bridge): SentLike | undefined {
  const g = core.ctx?.store.grant(b.gid);
  const t = g?.target;
  if (!g || !t || g.uid !== uid || t.gateway !== b.gateway) return undefined;
  const session = g.scope.kind === "room" ? core.ctx.store.session(g.id, b.room) : null;
  const ev = core.store.bySeq(b.seq);
  const accountId = session?.accountId ?? t.accountId ?? null;
  const projectId = session?.projectId ?? t.projectId ?? null;
  const status = statusOf(b);
  return { gateway: b.gateway, message_id: b.mid, agent_id: t.agentId, agent_name: g.name, account_id: accountId, project_id: projectId, text: ev && !ev.deleted ? eventText(ev) : "", at: b.at, status, done_at: status === "running" ? null : b.done || null, error: b.state === "failed" ? b.reason || null : null, reply_id: null };
}

/** 回调的 replyTo (或 ctx.dispatch.reply 的 messageId) 对上一次桥接转发: 原样找, 找不到去掉来源前缀再找; 回调体带的账号与对话优先。 */
export function bridgedSent(core: Core, uid: string, gateway: string, messageId: string, scope: { accountId?: string; projectId?: string } = {}): SentLike | undefined {
  if (!messageId || !core.ctx) return undefined;
  for (const mid of bareId(messageId) !== messageId ? [messageId, bareId(messageId)] : [messageId]) {
    const b = core.ctx.store.bridgeByMid(gateway, mid);
    const row = b ? rowOf(core, uid, b) : undefined;
    if (row) return { ...row, ...(scope.accountId && scope.projectId ? { account_id: scope.accountId, project_id: scope.projectId } : {}) };
    const p = pending.get(key(gateway, mid));
    if (p && p.uid === uid) return { gateway, message_id: mid, agent_id: p.agentId, agent_name: null, account_id: scope.accountId ?? p.accountId ?? null, project_id: scope.projectId ?? p.projectId ?? null, text: p.text, at: p.at, status: "running", done_at: null, error: null, reply_id: null };
  }
  return undefined;
}

/** 这个网关上颁发人此刻在跑的桥接发送 (原来是发送表里 running 且没超时的那几行)。 */
export function bridgedRunning(core: Core, uid: string, gateway: string, now = Date.now()): { agentId: string; accountId?: string; projectId?: string }[] {
  if (!core.ctx) return [];
  const out: { agentId: string; accountId?: string; projectId?: string }[] = [];
  const seen = new Set<string>();
  for (const b of core.ctx.store.openTurns()) {
    if (b.gateway !== gateway || b.state !== "forwarded" || !b.mid || now - b.at > CLOUD_AGENT_RUN_TIMEOUT_MS) continue;
    const r = rowOf(core, uid, b);
    if (!r) continue;
    if (r.account_id && r.project_id && (stopped.get(key(uid, gateway, r.account_id, r.project_id)) ?? 0) >= b.at) continue;
    seen.add(b.mid);
    out.push({ agentId: r.agent_id, ...(r.account_id ? { accountId: r.account_id } : {}), ...(r.project_id ? { projectId: r.project_id } : {}) });
  }
  for (const [k, p] of pending) {
    const [gw, mid] = k.split("\n");
    if (gw !== gateway || p.uid !== uid || seen.has(mid!) || now - p.at > PENDING_MS) continue;
    // ctx_bridge 已记上这个 mid: 以它为准 (上面按状态算过), 内存这笔作废
    if (core.ctx.store.bridgeByMid(gateway, mid!)) {
      pending.delete(k);
      continue;
    }
    out.push({ agentId: p.agentId, ...(p.accountId ? { accountId: p.accountId } : {}), ...(p.projectId ? { projectId: p.projectId } : {}) });
  }
  return out;
}

/** 插件面板的发送记录 (GET runs): 发送表里的 (人手发的, 直连派活) 加上同窗口里的桥接转发, 新的在前, 条数上限同发送表。 */
export function withBridged(core: Core, svc: CloudAgentService, gateway: string, now = Date.now()): ReturnType<CloudAgentService["runs"]> {
  const own = svc.runs(gateway, now);
  if (!core.ctx) return own;
  const have = new Set(own.map((r) => r.messageId));
  const extra = core.ctx.store
    .bridgesOn(gateway, now - CLOUD_AGENT_RUN_WINDOW_MS, CLOUD_AGENT_RUN_LIMIT)
    .flatMap((b) => {
      const r = have.has(b.mid) ? undefined : rowOf(core, svc.uid, b);
      if (!r) return [];
      const status = (r.status === "running" && now - r.at > CLOUD_AGENT_RUN_TIMEOUT_MS ? "timeout" : r.status) as ReturnType<CloudAgentService["runs"]>[number]["status"];
      return [{ messageId: r.message_id, ...(r.account_id ? { accountId: r.account_id } : {}), ...(r.project_id ? { projectId: r.project_id } : {}), agentId: r.agent_id, text: r.text, at: r.at, status, ...(r.done_at ? { doneAt: r.done_at } : {}), ...(r.error ? { error: r.error } : {}) }];
    });
  return [...own, ...extra].sort((a, b) => b.at - a.at).slice(0, CLOUD_AGENT_RUN_LIMIT);
}
