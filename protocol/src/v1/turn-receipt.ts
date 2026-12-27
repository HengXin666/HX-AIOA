// 回合回执 (#1209): 桥接回合落定时服务端以桥接 Agent 身份 @ 回起回合的人一次; 观测 "谁在听, 听了多少, 省了多少" 打开时现算; 该不该回执落定时记下 (#1736 二期), 观测只认记下的
import { API_V1 } from "./constants";
import { PATH_CTX } from "./ctx";
import { DISPATCH_PREV_LABEL } from "./dispatch-fail";
import { DISPATCH_STATS_WINDOW_MS } from "./dispatch-stats";
import { QUANT_HOUR_MS, QUANT_NO_BASE, quantLine, type QuantDayBody, type QuantLine } from "./quant";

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
// totals (#1736): 看得到的 Agent 合计, 两端与 CLI 都只显示它 (同一口径); prev 上一个 3 天 (每日汇总求和, 没记全不带); quant 可比的结论行
// unjudged (#1736 二期): 窗口里落定早于 "落定时记下该不该回执" 上线的回合数, 没有判定, 不进 turns / receipts, 只单列; 窗口滚过 3 天后归零
export type ReceiptTotals = { receipts: number; turns: number; savedMs: number; live: number; listeners: number; unjudged?: number };
export type ReceiptPrev = Pick<ReceiptTotals, "receipts" | "turns" | "savedMs">;
export type ReceiptStats = { since: number; now: number; windowMs: number; agents: ReceiptAgentStats[]; totals?: ReceiptTotals; prev?: ReceiptPrev; quant?: QuantLine[] };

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
export function receiptTotals(agents: readonly ReceiptAgentStats[]): ReceiptTotals {
  const who = new Set(agents.flatMap((a) => a.listeners.map((l) => l.id)));
  return agents.reduce((t, a) => ({ ...t, receipts: t.receipts + a.receipts, turns: t.turns + a.turns, savedMs: t.savedMs + a.savedMs, live: t.live + a.live }), { receipts: 0, turns: 0, savedMs: 0, live: 0, listeners: who.size });
}

/** 合计一行 (#1736 单一口径): 用服务端给的 totals, 老服务端没有时才本地合计。 */
export function receiptTotalText(s: Pick<ReceiptStats, "agents" | "totals">): string {
  const t = s.totals ?? receiptTotals(s.agents);
  return `合计: ${t.listeners} 个在听 · 回执 ${t.receipts} / 应回执 ${t.turns} · 省下等待 ${receiptSavedText(t.savedMs)} · 在线订阅 ${t.live}${receiptUnjudgedText(t.unjudged)}`;
}

/** 没记判定的回合 (#1736 二期): 有就在合计后面写明不计, 没有不写。 */
export const receiptUnjudgedText = (n?: number): string => (n ? ` · 另有 ${n} 回合落定早于判定记录, 不计` : "");

/** 窗口里只剩没记判定的回合 (#1736 二期): 空态写明几个不计, 不说 "没有回合"。 */
export const receiptUnjudgedEmptyText = (n: number): string => `近 3 天的 ${n} 个桥接回合都落定在判定记录上线前, 不计入回执覆盖率; 之后落定的回合才起算。`;

// 每日汇总 (#1736) 一小时的计数数组: 应回执回合, 发了回执的, 省下等待 (分)
export const RECEIPT_DAY_WIDTH = 3;
export type ReceiptTurn = { room: string; done: number; got: boolean; savedMs: number };

/** 一天的汇总体: 按落定时刻落在这天的回合, 群 -> 第几小时 -> [应回执, 回执, 省下分钟]。 */
export function receiptDayBody(turns: readonly ReceiptTurn[], dayStart: number): QuantDayBody {
  const out: QuantDayBody = {};
  for (const t of turns) {
    const h = Math.floor((t.done - dayStart) / QUANT_HOUR_MS);
    if (h < 0 || h > 23) continue;
    const room = (out[t.room] ??= {});
    const v = room[h] ?? [0, 0, 0];
    room[h] = [v[0]! + 1, v[1]! + (t.got ? 1 : 0), v[2]! + (t.got ? Math.round(t.savedMs / MINUTE_MS) : 0)];
  }
  return out;
}

export const receiptPrevOf = (v: readonly number[]): ReceiptPrev => ({ turns: v[0] ?? 0, receipts: v[1] ?? 0, savedMs: (v[2] ?? 0) * MINUTE_MS });
const FULL = 1;

/**
 * 两行 (#1736 重做), 分子分母同屏: 回执覆盖率 = 回执 / 应回执回合, 只和 "应回执全收到 100%" 比 (目标线, 与调度量无关);
 * 省下等待按每个回执回合摊 (分钟 / 回执回合), 不再比小时总量; 窗口里没有应回执的回合时不给。
 */
export function receiptQuant(cur: Pick<ReceiptTotals, "receipts" | "turns" | "savedMs">, prev?: ReceiptPrev): QuantLine[] {
  if (!cur.turns) return [];
  const coverage = quantLine({ key: "coverage", label: "回执覆盖率", kind: "rate", better: "up", numUnit: "个回执", denUnit: "个应回执回合", cur: { num: cur.receipts, den: cur.turns }, base: { label: "应回执全收到", target: FULL } });
  const min = (ms: number) => Math.round(ms / MINUTE_MS);
  const saved = quantLine(
    { key: "saved", label: "每回执回合省下等待", kind: "per", better: "up", numUnit: "分钟", perUnit: "分钟/回合", denUnit: "个回执回合", denName: "回执回合数", cur: { num: min(cur.savedMs), den: cur.receipts }, ...(prev && prev.receipts ? { base: { label: DISPATCH_PREV_LABEL, frac: { num: min(prev.savedMs), den: prev.receipts } } } : {}) },
    QUANT_NO_BASE,
  );
  return [coverage, saved];
}
