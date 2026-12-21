import { checkFeedKinds, FEED_ARTICLE_UNTIL, FEED_ARTICLE_UNTIL_TEXT, FEED_VISUAL_UNTIL, FEED_VISUAL_UNTIL_TEXT, feedArticleIssues, feedHasVisual, feedTitleStyle, feedTagsOf, PATH_AGENT_GUIDE, type ChatAgent, type ChatMeta, type EventData, type FeedData, type IngestWarning } from "@hx-aioa/protocol";
import { MAX_TEXT_LENGTH } from "./constants";
import { feedFormat } from "./agent-prompt";
import { DEFAULT_BOOK, sayPart, type PromptBook } from "./prompts/book";

export const CODE_FEED_REQUIRED = "feed_required";
export const CODE_VISUAL_REQUIRED = "visual_required";
export const CODE_VISUAL_MISSING = "visual_missing";
export const CODE_ARTICLE_INVALID = "article_invalid";
export const CODE_TITLE_STYLE = "title_style";
const MAX_REASONS = 8;
const MAX_NAMED = 3;
const CODE_BAD_KIND = "bad_request";
const UNPROCESSABLE = 422;
const BAD_REQUEST = 400;

export type FeedReject = { status: number; code: string; text: string };

/**
 * 信息流群的写入检查: feed 的标签必须在群标签表里; 外接 Agent 发 HTML 卡片直接拒收,
 * 错误里带上和专属指令同一份推送格式, 不然它们会一直按自己存的旧模板发 HTML。
 */
export function feedGuard(meta: ChatMeta | null | undefined, data: Record<string, unknown> | undefined, owner: boolean, book: PromptBook = DEFAULT_BOOK, now = Date.now()): FeedReject | null {
  if (meta?.view !== "feed") return null;
  const tags = feedTagsOf(meta).tags;
  const feed = data?.feed as FeedData | undefined;
  if (feed) {
    const bad = checkFeedKinds(feed.items.map((it) => it.kind), tags);
    if (bad) return { status: BAD_REQUEST, code: CODE_BAD_KIND, text: bad };
    for (const check of [feedVisual, feedArticle]) {
      const v = check(meta, feed, book, now);
      if (v && "status" in v) return v;
    }
    return null;
  }
  if (owner || !data?.html) return null;
  const text = sayPart(book, "api-errors", "feed", { title: meta.title || meta.channel, guidePath: PATH_AGENT_GUIDE, format: feedFormat(tags, book) });
  return { status: UNPROCESSABLE, code: CODE_FEED_REQUIRED, text };
}

/**
 * 缺图校验 (#874, 切点 feed.guard.visual 的 core: 实现): 信息流群按封面墙展示, 既没 cover 也没 series 的条目只能画大字封面;
 * 过渡期 (FEED_VISUAL_UNTIL 前) 照收, 回应带一条 visual_missing 警告, 之后整批 422 visual_required; 错误正文点名前几条。
 */
export function feedVisual(meta: ChatMeta, feed: FeedData, book: PromptBook = DEFAULT_BOOK, now = Date.now()): FeedReject | IngestWarning | null {
  const bare = feed.items.filter((it) => !feedHasVisual(it));
  if (!bare.length) return null;
  const items = bare.slice(0, MAX_NAMED).map((it) => `"${it.title}"`).join(", ") + (bare.length > MAX_NAMED ? " 等" : "");
  const late = now >= FEED_VISUAL_UNTIL;
  const when = late ? "这一批没有发出去。" : `这次照收, ${FEED_VISUAL_UNTIL_TEXT} 起会整批拒收。`;
  const text = sayPart(book, "api-errors", "visual", { title: meta.title || meta.channel, count: String(bare.length), items, when, guidePath: PATH_AGENT_GUIDE });
  return late ? { status: UNPROCESSABLE, code: CODE_VISUAL_REQUIRED, text } : { code: CODE_VISUAL_MISSING, text };
}

/**
 * 文章校验 (#896, 切点 feed.guard.article 的 core: 实现): form: article 的条目按协议 feedArticleIssues 逐条找不合格的地方;
 * 过渡期 (FEED_ARTICLE_UNTIL 前) 照收, 回应带一条 article_invalid 警告, 之后整批 422 article_invalid; 正文逐篇逐条写原因。
 */
export function feedArticle(meta: ChatMeta, feed: FeedData, book: PromptBook = DEFAULT_BOOK, now = Date.now()): FeedReject | IngestWarning | null {
  const bad = feed.items.map((it) => ({ it, why: feedArticleIssues(it) })).filter((x) => x.why.length);
  if (!bad.length) return null;
  const reasons = bad
    .slice(0, MAX_NAMED)
    .map(({ it, why }) => `- "${it.title}": ${why.slice(0, MAX_REASONS).join("; ")}`)
    .join("\n");
  const late = now >= FEED_ARTICLE_UNTIL;
  const when = late ? "这一批没有发出去。" : `这次照收, ${FEED_ARTICLE_UNTIL_TEXT} 起会整批拒收。`;
  const text = sayPart(book, "api-errors", "article", { title: meta.title || meta.channel, count: String(bad.length), reasons, when, guidePath: PATH_AGENT_GUIDE });
  return late ? { status: UNPROCESSABLE, code: CODE_ARTICLE_INVALID, text } : { code: CODE_ARTICLE_INVALID, text };
}

/** 标题文案 (#896): 只警告不拒收; 点名前几条与毛病。 */
export function feedTitleWarning(meta: ChatMeta, feed: FeedData, book: PromptBook = DEFAULT_BOOK): IngestWarning | null {
  const bad = feed.items.map((it) => ({ it, why: feedTitleStyle(it.title) })).filter((x) => x.why.length);
  if (!bad.length) return null;
  const items = bad
    .slice(0, MAX_NAMED)
    .map(({ it, why }) => `"${it.title}" (${why.join(", ")})`)
    .join(", ");
  return { code: CODE_TITLE_STYLE, text: sayPart(book, "api-errors", "title-style", { title: meta.title || meta.channel, items, guidePath: PATH_AGENT_GUIDE }) };
}

/** 写入成功但要提醒推送方的: 过渡期的缺图 (#874) 与文章不合格 (#896), 标题文案 (#896)。 */
export function feedWarnings(meta: ChatMeta | null | undefined, data: Record<string, unknown> | undefined, book: PromptBook = DEFAULT_BOOK, now = Date.now()): IngestWarning[] {
  const feed = data?.feed as FeedData | undefined;
  if (meta?.view !== "feed" || !feed) return [];
  const out: IngestWarning[] = [];
  for (const v of [feedVisual(meta, feed, book, now), feedArticle(meta, feed, book, now), feedTitleWarning(meta, feed, book)]) if (v && !("status" in v)) out.push(v);
  return out;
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
