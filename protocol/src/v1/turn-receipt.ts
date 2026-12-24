// 回合回执 (#1209): 桥接回合落定时服务端以桥接 Agent 身份 @ 回起回合的人一次; 观测 "谁在听, 听了多少, 省了多少" 打开时现算, 不建表不轮询
import { API_V1 } from "./constants";
import { PATH_CTX } from "./ctx";
import { DISPATCH_STATS_WINDOW_MS } from "./dispatch-stats";

// 起回合的人: 人是账号 id; 外接令牌是 ctx:<id>, 按模式分读写 (agent, 收得到 @) / 桥接 (bridge, 再 @ 会再派活) / 只读 (readonly)
export type TurnReceiptFrom = { id: string; name: string; kind: "user" | "agent" | "bridge" | "readonly" };

export const PATH_RECEIPT_STATS = `${API_V1}/receipts/stats`;
export const PATH_CTX_RECEIPT_STATS = `${PATH_CTX}/receipts/stats`;
export const RECEIPT_STATS_WINDOW_MS = DISPATCH_STATS_WINDOW_MS;
// 回执上线时刻 (#1209 PR #1219 服务端部署完, 2026-12-24 06:24:41 UTC): 之前落定的回合没有回执可发, 观测窗口起点取它与 3 天前较晚的那个 (#1228)
export const RECEIPT_SINCE = 1_798_093_481_000;

// via: receipt 是近 3 天收过它的回执, sub 是此刻挂着 ctx sub / ctx watch 收它的派活状态的连接
export type ReceiptListener = { id: string; name: string; via: "receipt" | "sub"; receipts: number };
// turns: 窗口内落定且应回执的回合 (#1228, 判据同落定发回执; 网关把几条 @ 并成一回合的算一回合); receipts: 其中发了回执的; missed: 应发未发的回合 (起回合那条的 seq), 正常为空
// savedMs: 发了回执的回合从派出到落定的时长合计 (原本要挂订阅等这么久); live: 此刻在线订阅连接数
export type ReceiptAgentStats = { agent: string; name: string; room: string; roomName: string; turns: number; receipts: number; missed: number[]; savedMs: number; live: number; listeners: ReceiptListener[] };
export type ReceiptStats = { since: number; now: number; windowMs: number; agents: ReceiptAgentStats[] };

export const RECEIPT_STATS_TITLE = "回执监听";
export const RECEIPT_STATS_COLUMNS = [
  { key: "listeners", label: "谁在听" },
  { key: "receipts", label: "回执" },
  { key: "turns", label: "应回执" },
  { key: "savedMs", label: "省下等待" },
  { key: "live", label: "在线订阅" },
] as const satisfies readonly { key: keyof ReceiptAgentStats; label: string }[];

const MINUTE_MS = 60_000;
const HOUR_MIN = 60;

/** 省下的等待时长: 不到 1 小时写分, 否则写 X 时 Y 分。 */
export function receiptSavedText(ms: number): string {
  const m = Math.round(ms / MINUTE_MS);
  return m < HOUR_MIN ? `${m} 分` : `${Math.floor(m / HOUR_MIN)} 时 ${m % HOUR_MIN} 分`;
}

/** 谁在听一格: 名字 (回执数), 在线订阅的标 "订阅中"。 */
export const receiptListenersText = (list: readonly ReceiptListener[]): string => list.map((l) => (l.via === "sub" ? `${l.name} (订阅中)` : `${l.name} (${l.receipts})`)).join(", ") || "-";

/** 合计一行: 回执, 落定回合, 省下等待, 在线订阅, 去重后的听的人数。 */
export function receiptTotals(agents: readonly ReceiptAgentStats[]): { receipts: number; turns: number; savedMs: number; live: number; listeners: number } {
  const who = new Set(agents.flatMap((a) => a.listeners.map((l) => l.id)));
  return agents.reduce((t, a) => ({ ...t, receipts: t.receipts + a.receipts, turns: t.turns + a.turns, savedMs: t.savedMs + a.savedMs, live: t.live + a.live }), { receipts: 0, turns: 0, savedMs: 0, live: 0, listeners: who.size });
}
