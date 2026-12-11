import { checkFeedKinds, feedTagsOf, PATH_AGENT_GUIDE, type ChatMeta, type FeedData } from "@hx-aioa/protocol";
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
