import type { MsgCard, MsgCardState } from "./chat-ext";

// 群里回合卡的版式 (#1859, 图例 #1777): top = A 有新内容整张顶到最新, 原位留一行淡提示; jump = B 不挪, 胶囊与卡尾一键定位
// 两端偏好同名同值 (Web Appearance.agentLayout, 安卓 AppearancePrefs.agentLayout); null = 默认 top (图例推荐)
export const AGENT_LAYOUTS = ["top", "jump"] as const;
export type AgentLayout = (typeof AGENT_LAYOUTS)[number];
export const AGENT_LAYOUT_DEFAULT: AgentLayout = "top";
export const AGENT_LAYOUT_TITLE = "云 Agent 消息";
export const AGENT_LAYOUT_LABEL: Record<AgentLayout, string> = { top: "A 顶到最新 (推荐)", jump: "B 一键定位" };
export const AGENT_LAYOUT_HINT: Record<AgentLayout, string> = { top: "有新内容时整条移到最下面, 原位置留一行提示", jump: "消息留在原位, 点输入框上方的胶囊跳回它" };

// 具名切点 (#578): 群流里回合卡怎么排 { rows, layout } -> LayoutRow[], core: turnLayoutRows; 卡尾 { card } -> TurnTail, core: turnTail; 定位 { seq } -> 滚到卡并高亮
export const POINT_TURN_LAYOUT = "ui.chat.turn.layout";
export const POINT_TURN_TAIL = "ui.chat.turn.tail";
export const POINT_TURN_LOCATE = "ui.chat.turn.locate";

// 卡尾的通知词 (取代另发的 "云 Agent「X」回复了" 通知卡, 服务端 render.ts 同一份)
export const TURN_TAIL_NOTE: Record<MsgCardState, string> = { going: "正在回复", done: "回复了", error: "回复出错" };
export const TURN_JUMP = "跳到它的消息";
export const TURN_LOCATE = "定位";
/** A 版式在卡原来的位置留的一行。 */
export const turnMovedLine = (who: string): string => `${who} 的消息已移到最新`;

export type LayoutItem = { seq: number; ts: number; card: MsgCard | null };
/** moved: A 版式里卡原来的位置 (只画一行提示), 卡本身排到最后。 */
export type LayoutRow<T extends LayoutItem> = { kind: "row"; item: T } | { kind: "moved"; item: T };

/** 回合卡的最近更新时刻: 卡头的 upd, 没有用 at。 */
const updOf = (c: MsgCard | null): number => (c?.face ? (c.face.upd ?? c.face.at) : 0);

/**
 * 群流的排法 (core: 实现): jump 原样; top 把 "更新晚于它后面最后一条别的消息" 的回合卡移到最后 (按更新先后),
 * 原位留 moved 行。只有后面有别人的消息时才算被刷上去, 已在最后的卡不动。
 */
export function turnLayoutRows<T extends LayoutItem>(items: readonly T[], layout: AgentLayout): LayoutRow<T>[] {
  if (layout === "jump") return items.map((item) => ({ kind: "row", item }));
  const after: number[] = [];
  for (let i = items.length - 1, m = 0; i >= 0; m = Math.max(m, items[i]!.ts), i--) after[i] = m;
  const moved = items.filter((x, i) => x.card?.face && i < items.length - 1 && updOf(x.card) > after[i]!);
  const set = new Set(moved.map((x) => x.seq));
  const out: LayoutRow<T>[] = items.map((item) => (set.has(item.seq) ? { kind: "moved", item } : { kind: "row", item }));
  return [...out, ...[...moved].sort((a, b) => updOf(a.card) - updOf(b.card)).map((item) => ({ kind: "row" as const, item }))];
}

/** 卡尾一行 (core: 实现): 状态词, 正在做的 (进行中那句) 或通知词, 最近更新时刻。 */
export type TurnTail = { state: MsgCardState; label: string; text: string; at: number };
export function turnTail(card: MsgCard): TurnTail | null {
  const f = card.face;
  if (!f) return null;
  return { state: card.state, label: f.state.label, text: card.state === "going" && f.live ? f.live : TURN_TAIL_NOTE[card.state], at: f.liveAt && card.state === "going" ? f.liveAt : (f.upd ?? f.at) };
}
