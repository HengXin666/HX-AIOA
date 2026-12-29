// 回合状态给下游 Agent 看 (#2350 P3): CtxMsg.turn 的形状, 回合卡那行的状态标签, 转发与触发包里点到的别的 Agent 的状态事实行
import { TURN_LABEL, turnStateOf, type TurnFacts, type TurnRow, type TurnState, type TurnView } from "./turn-state";

// at: 在跑的是回合开始时间, 落定的是落定时间; beat: 服务端记的最近心跳; seg: 本回合已到第几段
export type CtxMsgTurn = { state: TurnState; at: number; beat?: number; seg?: number };
// 触发包与转发里这条 @ 还点到的别的桥接 Agent (#2350 P3)
export type CtxTurnPeer = { name: string; turn: CtxMsgTurn };

// 这几态画落定时刻, 其余画心跳与段号
const SETTLED: readonly TurnState[] = ["done", "failed", "blocked"];
const SEP = " · ";
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const TZ_OFFSET_MIN = 480;

const pad = (n: number): string => String(n).padStart(2, "0");
const hm = (ts: number, offsetMin: number): string => {
  const d = new Date(ts + offsetMin * MINUTE_MS);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};
/** 多久前: 不到 1 分钟按秒, 不到 1 小时按分, 否则按小时。 */
export const ctxTurnAgo = (at: number, now: number): string => {
  const ms = Math.max(0, now - at);
  return ms < MINUTE_MS ? `${Math.floor(ms / SECOND_MS)} 秒前` : ms < HOUR_MS ? `${Math.floor(ms / MINUTE_MS)} 分前` : `${Math.floor(ms / HOUR_MS)} 小时前`;
};

/** turnStateOf 的结果收成消息上的字段: 落定的 at 取最后心跳 (落定时刻), 在跑的取回合开始。 */
export const ctxMsgTurn = (v: TurnView): CtxMsgTurn => (SETTLED.includes(v.state) ? { state: v.state, at: v.beat, ...(v.seg ? { seg: v.seg } : {}) } : { state: v.state, at: v.start, beat: v.beat, ...(v.seg ? { seg: v.seg } : {}) });
/** 一次转发此刻的回合状态, 只经 turnStateOf 判。 */
export const ctxTurnOf = (row: TurnRow, facts: TurnFacts, now: number): CtxMsgTurn => ctxMsgTurn(turnStateOf(row, facts, now));

function parts(t: CtxMsgTurn, now: number, offsetMin: number): string[] {
  const label = TURN_LABEL[t.state];
  if (SETTLED.includes(t.state)) return [label, `${hm(t.at, offsetMin)} ${t.state === "blocked" ? "起" : "落定"}`];
  return [label, ...(t.beat ? [`心跳 ${ctxTurnAgo(t.beat, now)}`] : []), ...(t.seg ? [`第 ${t.seg} 段`] : [])];
}

/** 回合卡那行名字后的标签: "[工作中 · 心跳 20 秒前 · 第 3 段]" / "[已完成 · 23:27 落定]"。 */
export const ctxTurnTag = (t: CtxMsgTurn, now: number, offsetMin = TZ_OFFSET_MIN): string => `[${parts(t, now, offsetMin).join(SEP)}]`;

/** 转发与触发包末尾的事实行: "(A 此刻: 工作中, 心跳 20 秒前, 第 3 段, 回合 23:20 开始)"; 只写事实, 不写该怎么做。 */
export function ctxTurnFact(p: CtxTurnPeer, now: number, offsetMin = TZ_OFFSET_MIN): string {
  const settled = SETTLED.includes(p.turn.state);
  const all = [...parts(p.turn, now, offsetMin), ...(settled || p.turn.state === "queued" ? [] : [`回合 ${hm(p.turn.at, offsetMin)} 开始`])];
  return `(${p.name} 此刻: ${all.join(", ")})`;
}

/** 几个 Agent 的事实行, 一个一行; 没有给空串。 */
export const ctxTurnFacts = (peers: readonly CtxTurnPeer[] | undefined, now: number, offsetMin = TZ_OFFSET_MIN): string => (peers ?? []).map((p) => ctxTurnFact(p, now, offsetMin)).join("\n");
