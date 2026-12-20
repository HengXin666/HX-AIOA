import { checkFeedKinds, feedTagsOf, PATH_AGENT_GUIDE, type ChatAgent, type ChatMeta, type EventData, type FeedData } from "@hx-aioa/protocol";
import { MAX_TEXT_LENGTH } from "./constants";
import { feedFormat } from "./agent-prompt";
import { DEFAULT_BOOK, sayPart, type PromptBook } from "./prompts/book";

export const CODE_FEED_REQUIRED = "feed_required";
const CODE_BAD_KIND = "bad_request";
const UNPROCESSABLE = 422;
const BAD_REQUEST = 400;

export type FeedReject = { status: number; code: string; text: string };

/**
 * 信息流群的写入检查: feed 的标签必须在群标签表里; 外接 Agent 发 HTML 卡片直接拒收,
 * 错误里带上和专属指令同一份推送格式, 不然它们会一直按自己存的旧模板发 HTML。
 */
export function feedGuard(meta: ChatMeta | null | undefined, data: Record<string, unknown> | undefined, owner: boolean, book: PromptBook = DEFAULT_BOOK): FeedReject | null {
  if (meta?.view !== "feed") return null;
  const tags = feedTagsOf(meta).tags;
  const feed = data?.feed as FeedData | undefined;
  if (feed) {
    const bad = checkFeedKinds(feed.items.map((it) => it.kind), tags);
    return bad ? { status: BAD_REQUEST, code: CODE_BAD_KIND, text: bad } : null;
  }
  if (owner || !data?.html) return null;
  const text = sayPart(book, "api-errors", "feed", { title: meta.title || meta.channel, guidePath: PATH_AGENT_GUIDE, format: feedFormat(tags, book) });
  return { status: UNPROCESSABLE, code: CODE_FEED_REQUIRED, text };
}

/**
 * 定时巡群关了 "回复按信息流展示" (#710, 同令牌的 feed): 信息流不画成卡片, 正文换成推送的原文 (JSON 代码块), 过长时退回原来的文字摘要;
 * 在写入检查之后做, 信息流群照样收得下。
 */
export function feedAsRaw(agent: Pick<ChatAgent, "feed"> | undefined, data: EventData | undefined): void {
  if (agent?.feed !== false || !data?.feed) return;
  const raw = "```json\n" + JSON.stringify(data.feed, null, 2) + "\n```";
  delete data.feed;
  if (raw.length <= MAX_TEXT_LENGTH) data.summary = raw;
}
