import { API_V1 } from "./constants";

// 消息表情反应 (#999): 消息带 reactions, 贴 / 取消 / 查谁贴了, 变化推 reaction 帧; 服务端 server/src/reactions.ts, 切点 message.reaction.set

export type ReactionUser = { id: string; name: string };
// emoji 按第一次有人贴的先后, users 按贴的先后
export type Reaction = { emoji: string; users: ReactionUser[] };
export type ReactionBody = { emoji: string };
export type ReactionsReply = { seq: number; reactions: Reaction[] };
export const FRAME_REACTION = "reaction";
export type ReactionFrame = { t: typeof FRAME_REACTION; channel: string; seq: number; reactions: Reaction[] };

// PUT 贴, DELETE 取消 (?emoji= 或 body), GET 谁贴了
export const PATH_EVENT_REACTIONS = `${API_V1}/events/seq/{seq}/reactions`;
// 外接令牌 (hxc_) 版 (#999 片3, CLI ctx react): 同请求同回包, 判权按令牌的群范围与 send 权限
export const PATH_CTX_EVENT_REACTIONS = `${API_V1}/ctx/events/seq/{seq}/reactions`;
export const QUERY_EMOJI = "emoji";
export const POINT_REACTION_SET = "message.reaction.set";
// 一个表情 (含 ZWJ 组合与国旗) 最多这么多 UTF-16 码元; 一条消息最多这么多种
export const REACTION_EMOJI_MAX = 16;
export const REACTION_KINDS_MAX = 20;

// 只收表情字符本身与它的修饰: 变体符, 肤色, ZWJ, 键帽, 国旗区域符
const EMOJI_CHARS = /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|\u200d|\ufe0f|\u20e3|[#*0-9])+$/u;
const EMOJI_CORE = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u;

function graphemes(s: string): number {
  const Seg = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  return Seg ? [...new Seg(undefined, { granularity: "grapheme" }).segment(s)].length : 1;
}

/** 规范成一个表情; 不合法回 null。 */
export function reactionEmoji(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const e = raw.trim();
  if (!e || e.length > REACTION_EMOJI_MAX) return null;
  if (!EMOJI_CHARS.test(e) || !EMOJI_CORE.test(e)) return null;
  return graphemes(e) === 1 ? e : null;
}

/** 贴上或取消一人一个表情; changed 为假时原样返回 (幂等)。 */
export function applyReaction(list: readonly Reaction[] | undefined, user: ReactionUser, emoji: string, on: boolean): { reactions: Reaction[]; changed: boolean } {
  const cur = list ?? [];
  const hit = cur.find((r) => r.emoji === emoji);
  const has = !!hit && hit.users.some((u) => u.id === user.id);
  if (has === on) return { reactions: [...cur], changed: false };
  if (on) {
    const next = hit ? cur.map((r) => (r === hit ? { emoji, users: [...r.users, user] } : r)) : [...cur, { emoji, users: [user] }];
    return { reactions: next, changed: true };
  }
  const next = cur.map((r) => (r === hit ? { emoji, users: r.users.filter((u) => u.id !== user.id) } : r)).filter((r) => r.users.length > 0);
  return { reactions: next, changed: true };
}

/** 再贴一种新表情会不会超过种类上限。 */
export const reactionFull = (list: readonly Reaction[] | undefined, emoji: string): boolean =>
  (list?.length ?? 0) >= REACTION_KINDS_MAX && !list!.some((r) => r.emoji === emoji);
