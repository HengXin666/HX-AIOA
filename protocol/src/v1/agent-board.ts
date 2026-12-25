import { CTX_MENTION_PREFIX, CTX_WORK_LABEL, ctxSourceId, ctxWorkOf, type CtxGrant } from "./ctx";
import { CTX_ONLINE_LABEL } from "./gateway-online";
import type { PresenceEntry } from "./presence";

// 全局 Agent 状态 (#1490): 各群 presence 帧与我接入的令牌合成每个 Agent 一行, 只用已推到端上的数据, 不另发请求
// 切点 ui.shell.agent.board: 入参 AgentBoardIn, 结果 AgentBoard; core: agentBoard
export const POINT_AGENT_BOARD = "ui.shell.agent.board";
export type AgentBoardState = "working" | "failed" | "timeout" | "standby" | "idle";
export type AgentBoardGroup = "working" | "abnormal" | "standby" | "idle";
export const AGENT_BOARD_GROUPS: readonly AgentBoardGroup[] = ["working", "abnormal", "standby", "idle"];
export const AGENT_BOARD_GROUP_LABEL: Record<AgentBoardGroup, string> = { working: CTX_WORK_LABEL.working, abnormal: "异常", standby: "待命", idle: "空闲" };
export const AGENT_BOARD_LABEL: Record<AgentBoardState, string> = { ...CTX_WORK_LABEL, standby: CTX_ONLINE_LABEL.standby, idle: "空闲" };
const GROUP_OF: Record<AgentBoardState, AgentBoardGroup> = { working: "working", failed: "abnormal", timeout: "abnormal", standby: "standby", idle: "idle" };
export const AGENT_BOARD_TITLE = "Agent 状态";
export const AGENT_BOARD_EMPTY = "还没有接入的 Agent";

// seen: 端上第一次收到这条状态的时间 (ms), 条目自己没带 work.at 时当最后活动
export type AgentBoardEntry = PresenceEntry & { seen?: number };
export type AgentBoardRoom = { channel: string; typing: readonly AgentBoardEntry[]; listening: readonly AgentBoardEntry[] };
export type AgentBoardIn = { rooms: readonly AgentBoardRoom[]; grants: readonly Pick<CtxGrant, "id" | "name" | "scope" | "joined" | "used" | "expires">[]; now: number };
// text: 工作中时此刻在做什么, 异常时原因; at: 最后活动时间, 不知道时没有
export type AgentBoardRow = { id: string; name: string; state: AgentBoardState; group: AgentBoardGroup; label: string; channel?: string; topic?: number; text?: string; at?: number };
export type AgentBoard = { rows: AgentBoardRow[]; count: Record<AgentBoardGroup, number> };

// typing 里只有 Agent 算数: 服务端替它算了 work 的, 或外接令牌 (ctx:) 自报的处理中; 真人输入中不算
export const agentTyping = (e: PresenceEntry): boolean => !!e.work || e.id.startsWith(CTX_MENTION_PREFIX);

/** 每个 Agent 现在算哪种: 工作中与异常每个群各一行 (同一 Agent 可能在几个群同时跑), 在线 · 待命与空闲每个 Agent 一行; 已在前面出现的不再算空闲。 */
export function agentBoard(x: AgentBoardIn): AgentBoard {
  const rows: AgentBoardRow[] = [];
  const busy = new Set<string>();
  const row = (r: Omit<AgentBoardRow, "group" | "label">): AgentBoardRow => ({ ...r, group: GROUP_OF[r.state], label: AGENT_BOARD_LABEL[r.state] });
  for (const room of x.rooms) {
    for (const e of room.typing) {
      if (!agentTyping(e)) continue;
      const w = ctxWorkOf(e, x.now);
      const text = w.state === "working" ? w.live : w.reason;
      const at = e.work?.at ?? e.seen;
      rows.push(row({ id: e.id, name: e.name, state: w.state, channel: room.channel, ...(e.topic !== undefined ? { topic: e.topic } : {}), ...(text ? { text } : {}), ...(at ? { at } : {}) }));
      busy.add(e.id);
    }
  }
  const standby = new Set<string>();
  for (const room of x.rooms) {
    for (const e of room.listening) {
      if (busy.has(e.id) || standby.has(e.id)) continue;
      standby.add(e.id);
      rows.push(row({ id: e.id, name: e.name, state: "standby", channel: room.channel, ...(e.seen ? { at: e.seen } : {}) }));
    }
  }
  for (const g of x.grants) {
    const id = ctxSourceId(g.id);
    if (!g.joined || g.expires <= x.now || busy.has(id) || standby.has(id)) continue;
    const at = Math.max(g.used ?? 0, g.joined);
    rows.push(row({ id, name: g.name, state: "idle", ...(g.scope.kind === "room" ? { channel: g.scope.channel, ...(g.scope.topic !== undefined ? { topic: g.scope.topic } : {}) } : {}), at }));
  }
  const order = (r: AgentBoardRow) => AGENT_BOARD_GROUPS.indexOf(r.group);
  rows.sort((a, b) => order(a) - order(b) || (b.at ?? 0) - (a.at ?? 0));
  const count = { working: 0, abnormal: 0, standby: 0, idle: 0 };
  for (const r of rows) count[r.group]++;
  return { rows, count };
}

/** 侧栏一行的计数: 只写有的几种, "2 工作中 · 1 异常 · 3 空闲"; 一个都没有时写空态。 */
export function agentBoardSummary(count: Record<AgentBoardGroup, number>): string {
  const parts = AGENT_BOARD_GROUPS.filter((g) => count[g] > 0).map((g) => `${count[g]} ${AGENT_BOARD_GROUP_LABEL[g]}`);
  return parts.length ? parts.join(" · ") : AGENT_BOARD_EMPTY;
}

/** 桥接 Agent 这一回合最近一次动静 (#1490): 转发记录里最晚的转发, 回调, 新回复或网关说还在跑的时间。 */
export const bridgeLastAt = (rows: readonly { at: number; done: number }[]): number => rows.reduce((m, r) => Math.max(m, r.at, r.done), 0);
