// 桥接 Agent 监控 (#998 片5): 调度方一查看到每个桥接 Agent 在哪个群 / 议题, 接的哪条活, 状态与最后活动
import { ctxBridgeTurnOpen, MENTION_REASON, PATH_CTX, type CtxBridgeRow } from "./ctx";
import { wsBlockLine } from "./ws-ready";

export const PATH_CTX_BRIDGES = `${PATH_CTX}/bridges`;
// pending 已颁令牌还没报到; working 有回合在跑或排队; idle 没活或上一回合已回完; timeout 等回调超时没回, 或送达后过了报到时限没报到; error 投递或回复失败
export type CtxBridgeState = "pending" | "working" | "idle" | "timeout" | "error";
export const CTX_BRIDGE_STATE_LABEL: Record<CtxBridgeState, string> = { pending: "待确认", working: "进行中", idle: "空闲", timeout: "超时未回复", error: "异常" };
const WAIT_JOIN = "接入说明已送达, 还没报到";
const WAIT_DELIVER = "接入说明还在送";
const QUEUED = "排队中";
// 报到时限: 接入说明送达后装 CLI 与 skill 再报到, 正常几分钟; 给开工确认 (5 分钟) 的 3 倍, 过了还没报到判超时未回复, 不再当忙, 可换人
const MINUTE_MS = 60_000;
export const CTX_BRIDGE_JOIN_MS = 15 * MINUTE_MS;
const JOIN_LATE_HEAD = "接入说明送达";
const joinLate = (min: number) => `${JOIN_LATE_HEAD} ${min} 分钟没报到, 不算忙, 可换人 (hxaioa ctx swap)`;
/** 超时未回复里是送达后没报到的那种 (按原因认, 人员池与对账据此说 "没报到" 而不是 "上一回合超时")。 */
export const bridgeJoinLate = (b: { state: CtxBridgeState; reason?: string }): boolean => b.state === "timeout" && !!b.reason?.startsWith(JOIN_LATE_HEAD);
// task: 当前 (或最近一次) 派给它的那条 @ 的 seq 与转发时间; lastActive: 令牌最近一次使用, 报到, 转发或落定里最晚的
// wsBlock (#2024): 工作区不通的原因 (wsBlockOf); hxaioa ctx reconnect <id> 或 --stale 取消重开
export type CtxBridgeInfo = { id: string; name: string; gateway: string; agentId: string; room: string; topic?: number; state: CtxBridgeState; reason?: string; task?: { seq: number; at: number }; lastActive: number; expires: number; wsBlock?: string };
export type CtxBridges = { bridges: CtxBridgeInfo[]; now: number };

/** 一个桥接 Agent 的状态: 没报到是待确认, 送达过了报到时限且没有回合在跑是超时未回复; 否则看最近一回合 (还在进行是进行中, 等回调过点是超时, 失败是异常, 回完或没活是空闲)。 */
export function ctxBridgeState(g: { id?: string; joined?: number; delivered?: number; autoSwap?: { why: string }; wsBlock?: string; wsFailed?: true }, last: CtxBridgeRow | null, now: number): { state: CtxBridgeState; reason?: string } {
  // 报到了但自检没过 (#2024): 真连过证明连不上, 不管回合在不在跑都是异常, 原因带一键修复, 自动换人与 ctx swap 据此换
  if (g.joined && g.wsFailed && g.wsBlock) return { state: "error", reason: wsBlockLine(g.wsBlock, g.id) };
  if (!g.joined) {
    if (!g.delivered || now - g.delivered < CTX_BRIDGE_JOIN_MS) return { state: "pending", reason: g.delivered ? WAIT_JOIN : WAIT_DELIVER };
    if (last?.state === "queued" || (last && ctxBridgeTurnOpen(last, now))) return { state: "working", ...(last.live ? { reason: last.live } : last.state === "queued" ? { reason: QUEUED } : {}) };
    const late = joinLate(Math.floor((now - g.delivered) / MINUTE_MS));
    return { state: "timeout", reason: g.autoSwap ? `${late}; ${g.autoSwap.why}` : late };
  }
  if (!last) return { state: "idle" };
  if (last.state === "queued") return { state: "working", reason: last.live || QUEUED };
  if (last.state === "failed") return { state: "error", ...(last.reason ? { reason: last.reason } : {}) };
  if (ctxBridgeTurnOpen(last, now)) return { state: "working", ...(last.live ? { reason: last.live } : {}) };
  return last.state === "forwarded" ? { state: "timeout" } : { state: "idle" };
}

// 切点 agent.topic.follow 的 core (#2075): 在这个议题发过言又没在跑的桥接 Agent 跟回来
export const ctxTopicFollowCore = (x: { spoke: boolean; idle: boolean }): { follow: boolean } => ({ follow: x.spoke && x.idle });
/** 议题范围的 Agent 在别的议题里被 @ (#2075): 写明它现在在哪个议题, 议题没了照旧一句。 */
export const mentionTopicReason = (t?: { id: number; title: string }): string => (t ? `它现在只在议题#${t.id}「${t.title}」里干活, 去那里 @ 它` : MENTION_REASON.topic);
