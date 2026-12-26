// 桥接 Agent 监控 (#998 片5): 调度方一查看到每个桥接 Agent 在哪个群 / 议题, 接的哪条活, 状态与最后活动
import { ctxBridgeTurnOpen, PATH_CTX, type CtxBridgeRow } from "./ctx";

export const PATH_CTX_BRIDGES = `${PATH_CTX}/bridges`;
// pending 已颁令牌还没报到; working 有回合在跑或排队; idle 没活或上一回合已回完; timeout 等回调超时没回; error 投递或回复失败
export type CtxBridgeState = "pending" | "working" | "idle" | "timeout" | "error";
export const CTX_BRIDGE_STATE_LABEL: Record<CtxBridgeState, string> = { pending: "待确认", working: "进行中", idle: "空闲", timeout: "超时未回复", error: "异常" };
const WAIT_JOIN = "接入说明已送达, 还没报到";
const WAIT_DELIVER = "接入说明还在送";
const QUEUED = "排队中";
// task: 当前 (或最近一次) 派给它的那条 @ 的 seq 与转发时间; lastActive: 令牌最近一次使用, 报到, 转发或落定里最晚的
// noWorkspace (#1821): 没带工作区的旧接入, 连不上工作区; hxaioa ctx reconnect <id> 或 --stale 取消重开
export type CtxBridgeInfo = { id: string; name: string; gateway: string; agentId: string; room: string; topic?: number; state: CtxBridgeState; reason?: string; task?: { seq: number; at: number }; lastActive: number; expires: number; noWorkspace?: true };
export type CtxBridges = { bridges: CtxBridgeInfo[]; now: number };

/** 一个桥接 Agent 的状态: 没报到是待确认; 否则看最近一回合 (还在进行是进行中, 等回调过点是超时, 失败是异常, 回完或没活是空闲)。 */
export function ctxBridgeState(g: { joined?: number; delivered?: number }, last: CtxBridgeRow | null, now: number): { state: CtxBridgeState; reason?: string } {
  if (!g.joined) return { state: "pending", reason: g.delivered ? WAIT_JOIN : WAIT_DELIVER };
  if (!last) return { state: "idle" };
  if (last.state === "queued") return { state: "working", reason: last.live || QUEUED };
  if (last.state === "failed") return { state: "error", ...(last.reason ? { reason: last.reason } : {}) };
  if (ctxBridgeTurnOpen(last, now)) return { state: "working", ...(last.live ? { reason: last.live } : {}) };
  return last.state === "forwarded" ? { state: "timeout" } : { state: "idle" };
}
