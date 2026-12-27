import type { MsgCard } from "./chat-ext";

// 云 Agent 群消息的两种版式 (#1835, 图例 #1777, 主人 2026-12-26: "两种都实现，设置里可以切换、能预览效果，默认用推荐的那版"):
// latest = 图例 A, 有新内容整条画到最下面, 原位置留一行淡提示; locate = 图例 B, 卡留在这一回合开始的位置, 短回复带定位键, 输入框上方胶囊一点就跳过去
export const TURN_LAYOUTS = ["latest", "locate"] as const;
export type TurnLayout = (typeof TURN_LAYOUTS)[number];
export const TURN_LAYOUT_DEFAULT: TurnLayout = "latest";
export const TURN_LAYOUT_TITLE = "云 Agent 消息";
export const TURN_LAYOUT_TEXT: Record<TurnLayout, string> = { latest: "顶到最新", locate: "原位定位" };
export const TURN_LAYOUT_NOTE: Record<TurnLayout, string> = {
  latest: "有新内容时整条移到最下面, 原位置留一行淡提示",
  locate: "消息留在原位, 它的短回复和输入框上方的胶囊一点就跳过去",
};
export const TURN_LAYOUT_RECOMMENDED = "推荐";
// 切点 (#578): 群流里回合卡放哪 (core 是 turnLayout), 设置值的读写 (core 是本机外观的 turn 字段), 卡尾的状态与小字
export const TURN_LAYOUT_POINT = "ui.chat.turn.layout";
export const TURN_LAYOUT_PREF_POINT = "ui.settings.turn-layout";
export const TURN_TAIL_POINT = "ui.chat.turn.tail";
export const TURN_LOCATE = "定位";

/** 认得的版式, 认不出的为 null (按默认)。 */
export const turnLayoutOf = (v: unknown): TurnLayout | null => (TURN_LAYOUTS.includes(v as TurnLayout) ? (v as TurnLayout) : null);
/** A 版式原位置那一行淡提示。 */
export const turnMovedLine = (name: string, time: string): string => `${name} 的消息已移到最新 ↓ (${time} 更新)`;
/** B 版式输入框上方的胶囊 (替掉 "N 个 Agent 工作中"): 跳到它最近那条。 */
export const turnPillLine = (name: string): string => `${name} 工作中 · 跳到它的消息 ↓`;

// 卡尾小字 (#1835): 原来单独发一条的通知 (已回复 / 出错 / 收到补充) 续在卡的尾部; at 是那件事发生的时间, 两端写成 HH:mm 或 刚刚
export const MSG_CARD_TAIL_TONES = ["info", "success", "danger"] as const;
// run: 这条小字属于哪一次发送 (通知群一个会话一张卡时按它认每次发送的状态)
export type MsgCardTail = { at: number; text: string; tone?: (typeof MSG_CARD_TAIL_TONES)[number]; run?: string };
export const MAX_CARD_TAIL = 8;
const TAIL_TEXT_MAX = 200;
export const TAIL_REPLIED = "已回复";
export const TAIL_ERROR = "回复出错";
export const TAIL_MORE = "收到补充, 继续做";

/** 卡上的 tail: 只留认得的项, 最多 MAX_CARD_TAIL 条 (新的在后)。 */
export function parseCardTail(v: unknown): MsgCardTail[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = v.flatMap((x): MsgCardTail[] => {
    const o = typeof x === "object" && x !== null ? (x as Record<string, unknown>) : {};
    if (typeof o.at !== "number" || typeof o.text !== "string" || !o.text) return [];
    const tone = MSG_CARD_TAIL_TONES.find((t) => t === o.tone);
    const run = typeof o.run === "string" && o.run ? o.run.slice(0, TAIL_TEXT_MAX) : undefined;
    return [{ at: o.at, text: o.text.slice(0, TAIL_TEXT_MAX), ...(tone ? { tone } : {}), ...(run ? { run } : {}) }];
  });
  return out.length ? out.slice(-MAX_CARD_TAIL) : undefined;
}

/** 卡尾接一条; 和最后一条同文时只换时间 (同一件事不叠两行)。 */
export function withTail(card: MsgCard, t: MsgCardTail): MsgCard {
  const list = [...(card.tail ?? [])];
  const last = list[list.length - 1];
  if (last?.text === t.text) list[list.length - 1] = t;
  else list.push(t);
  return { ...card, tail: list.slice(-MAX_CARD_TAIL) };
}

// ---- 群流排版 (切点 ui.chat.turn.layout 的 core) ----
// 一行群消息: 回合卡带 turn (开始时间, 最近一次变的时间, 起这回合那条 @ 的 seq); short 是它别的短消息 (B 版式带定位键)
// hidden: 这条不在群流里画 (收进框或卡的), 算 "离得近" 时不数它, 虚线也不经过它 (#29821)
export type TurnRowIn = { seq: number; ts: number; from: string; turn?: { start: number; upd: number; src?: number }; hidden?: boolean };
// 排好的一项: 画这条消息, 或 (A 版式) 原位置的淡提示 (指向移走的那张卡); near: 卡离原位近, 原位画虚线起点而不是一行字 (#29821)
export type TurnSlot = { seq: number } | { moved: number; from: string; upd: number; near?: true };
// link: A 版式离得近时, 原位与卡之间的普通消息 -> 卡, 左侧画一条虚线把原位连到卡 (#29821)
export type TurnLayoutOut = { slots: TurnSlot[]; locate: Map<number, number>; latest: Map<string, number>; link: Map<number, number> };
// 卡移走后与原位隔着不超过这么多条普通消息算 "离得近": 画虚线连接, 不写 "已移到最新" (#29821, 主人: "消息移到最新且离得近时显示虚线连接、不要只写已移到最新")
export const TURN_NEAR_ROWS = 3;

type Placed = { seq: number; gap: number; key: number };

/** 卡该插在第几行普通消息之后: src 在列表里时紧跟 src, 否则跟在最后一条不晚于 at 的消息之后。 */
function gapOf(plain: readonly TurnRowIn[], at: number, src?: number): number {
  if (src !== undefined) {
    const i = plain.findIndex((r) => r.seq === src);
    if (i >= 0) return i + 1;
  }
  let g = 0;
  for (let i = 0; i < plain.length; i++) if (plain[i]!.ts <= at) g = i + 1;
  return g;
}

/**
 * 两种版式排群流 (#1835): 普通消息按 seq 不动; latest 时每张回合卡放到它最近一次变的时间位置, 不在开始位置时原位留一行淡提示 (隔着不超过 TURN_NEAR_ROWS 条时改成虚线连到卡, link 是虚线经过的那几条);
 * locate 时卡放回这一回合开始的位置 (紧跟起它的那条 @), 它之后同一发送者的普通消息带定位键指向它最近那张卡。latest 记每个发送者最近那张卡 (胶囊跳到它)。
 */
export function turnLayout(rows: readonly TurnRowIn[], layout: TurnLayout): TurnLayoutOut {
  const plain = rows.filter((r) => !r.turn);
  const cards = rows.filter((r): r is TurnRowIn & { turn: NonNullable<TurnRowIn["turn"]> } => !!r.turn);
  const latest = new Map<string, number>();
  const newest = new Map<string, number>();
  for (const c of cards) {
    if ((newest.get(c.from) ?? -1) > c.turn.upd) continue;
    newest.set(c.from, c.turn.upd);
    latest.set(c.from, c.seq);
  }
  const placed: Placed[] = [];
  const hints: { gap: number; key: number; slot: TurnSlot }[] = [];
  const link = new Map<number, number>();
  for (const c of cards) {
    const origin = gapOf(plain, c.turn.start, c.turn.src);
    if (layout === "locate") {
      placed.push({ seq: c.seq, gap: origin, key: c.turn.start });
      continue;
    }
    const gap = Math.max(origin, gapOf(plain, c.turn.upd));
    placed.push({ seq: c.seq, gap, key: c.turn.upd });
    if (gap === origin) continue;
    const between = plain.slice(origin, gap).filter((r) => !r.hidden);
    const near = between.length <= TURN_NEAR_ROWS;
    hints.push({ gap: origin, key: c.turn.start, slot: { moved: c.seq, from: c.from, upd: c.turn.upd, ...(near ? { near: true as const } : {}) } });
    if (near) for (const r of between) if (!link.has(r.seq)) link.set(r.seq, c.seq);
  }
  const extra = [...placed.map((p) => ({ gap: p.gap, key: p.key, slot: { seq: p.seq } as TurnSlot })), ...hints].sort((a, b) => a.gap - b.gap || a.key - b.key);
  const slots: TurnSlot[] = [];
  let k = 0;
  for (let g = 0; g <= plain.length; g++) {
    while (k < extra.length && extra[k]!.gap === g) slots.push(extra[k++]!.slot);
    if (g < plain.length) slots.push({ seq: plain[g]!.seq });
  }
  const locate = new Map<number, number>();
  if (layout === "locate") {
    const at = new Map(slots.map((s, i) => ["seq" in s ? s.seq : -1, i]));
    for (const r of plain) {
      const card = latest.get(r.from);
      if (card !== undefined && (at.get(r.seq) ?? 0) > (at.get(card) ?? Infinity)) locate.set(r.seq, card);
    }
  }
  return { slots, locate, latest, link };
}
