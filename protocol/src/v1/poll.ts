import { API_V1 } from "./constants";
import type { ReactionUser } from "./reaction";

// 投票 (#1033 片8): 一条群消息带 data.poll, 投票原地改这条不换 seq, 变化推 poll 帧; 服务端 server/src/polls.ts, 切点 message.poll.create / message.poll.cast

// users 按投的先后; by 是发起人 (来源 id)
export type PollOption = { text: string; users: ReactionUser[] };
export type Poll = { question: string; options: PollOption[]; multi: boolean; by: string };
export type PollCreate = { room: string; question: string; options: string[]; multi: boolean; topic?: number; reply?: number };
// choices: 选项下标 (从 0 起); 空表示撤回自己的票
export type PollCastBody = { choices: number[] };
export type PollReply = { seq: number; poll: Poll };
export const FRAME_POLL = "poll";
export type PollFrame = { t: typeof FRAME_POLL; channel: string; seq: number; poll: Poll };

// POST 发起 (回 { seq, poll }); GET 看结果, PUT 投票 (都回 { seq, poll }); 外接令牌 (hxc_) 版, CLI ctx vote
export const PATH_CTX_POLLS = `${API_V1}/ctx/polls`;
export const PATH_CTX_EVENT_POLL = `${API_V1}/ctx/events/seq/{seq}/poll`;
export const POINT_POLL_CREATE = "message.poll.create";
export const POINT_POLL_CAST = "message.poll.cast";
export const POLL_QUESTION_MAX = 200;
export const POLL_OPTION_MAX = 80;
export const POLL_OPTIONS_MIN = 2;
export const POLL_OPTIONS_MAX = 10;

const posInt = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;

/** 发起请求的边界校验; 不合法回报错文字。选项去掉首尾空白, 重复的算不合法。 */
export function parsePollCreate(raw: unknown): PollCreate | string {
  const b = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  if (typeof b.room !== "string" || !b.room) return "room 必填";
  const question = typeof b.question === "string" ? b.question.trim() : "";
  if (!question || question.length > POLL_QUESTION_MAX) return `问题必填, 最多 ${POLL_QUESTION_MAX} 字`;
  if (!Array.isArray(b.options)) return "options 需为选项文字的列表";
  const options = b.options.map((o) => (typeof o === "string" ? o.trim() : ""));
  if (options.length < POLL_OPTIONS_MIN || options.length > POLL_OPTIONS_MAX) return `选项要 ${POLL_OPTIONS_MIN} 到 ${POLL_OPTIONS_MAX} 个`;
  if (options.some((o) => !o || o.length > POLL_OPTION_MAX)) return `每个选项不能为空, 最多 ${POLL_OPTION_MAX} 字`;
  if (new Set(options).size !== options.length) return "选项不能重复";
  if (b.multi !== undefined && typeof b.multi !== "boolean") return "multi 需为布尔值";
  if (b.topic !== undefined && !posInt(b.topic)) return "topic 须是议题 id";
  if (b.reply !== undefined && !posInt(b.reply)) return "reply 须是消息 seq";
  return { room: b.room, question, options, multi: b.multi === true, ...(posInt(b.topic) ? { topic: b.topic } : {}), ...(posInt(b.reply) ? { reply: b.reply } : {}) };
}

/** 投票请求的选项下标: 去重排序; 越界, 单选投多个都回报错文字。 */
export function pollChoices(raw: unknown, poll: Poll): number[] | string {
  const list = (typeof raw === "object" && raw !== null ? (raw as { choices?: unknown }).choices : undefined) as unknown;
  if (!Array.isArray(list) || list.some((n) => !Number.isSafeInteger(n) || (n as number) < 0 || (n as number) >= poll.options.length)) return `choices 需为选项下标 (0 到 ${poll.options.length - 1}) 的列表`;
  const out = [...new Set(list as number[])].sort((a, b) => a - b);
  if (!poll.multi && out.length > 1) return "这是单选投票, 只能投一个";
  return out;
}

export const newPoll = (c: PollCreate, by: string): Poll => ({ question: c.question, options: c.options.map((text) => ({ text, users: [] })), multi: c.multi, by });

/** 把这个人的票换成 choices (空即撤回); 和原来一样时 changed 为假 (幂等)。 */
export function applyVote(poll: Poll, user: ReactionUser, choices: readonly number[]): { poll: Poll; changed: boolean } {
  const want = new Set(choices);
  const changed = poll.options.some((o, i) => o.users.some((u) => u.id === user.id) !== want.has(i));
  if (!changed) return { poll, changed };
  const options = poll.options.map((o, i) => {
    const rest = o.users.filter((u) => u.id !== user.id);
    return { text: o.text, users: want.has(i) ? [...rest, user] : rest };
  });
  return { poll: { ...poll, options }, changed };
}

/** 消息正文: 不认投票的客户端和通知照样看得懂。 */
export const pollText = (p: Pick<Poll, "question" | "multi"> & { options: readonly { text: string }[] }): string =>
  [`📊 投票${p.multi ? " (多选)" : ""}: ${p.question}`, ...p.options.map((o, i) => `${i + 1}. ${o.text}`)].join("\n");
