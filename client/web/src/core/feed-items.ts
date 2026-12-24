import { FEED_ATTENTIONS, FEED_STATUSES, feedHeadsOf, feedIsArticle, feedIsNotice, feedIsRelease, feedMergeSeries, feedReadingMinutes, type FeedAttention, type FeedCover, type FeedQuote, type FeedRel, type FeedSeries, type FeedStatus, type FeedTag, type FeedVerdict, type ViewNode } from "@hx-aioa/protocol";
import { textOf, type Message } from "./chats";

export const TAG_OTHER = "other";
// 统一推送卡片的一条 (对照安卓 feed/FeedModel.kt); key 用于去重和本机标记
export type FeedEntry = {
  key: string;
  title: string;
  url?: string;
  site?: string;
  kind: string;
  status?: FeedStatus;
  summary?: string;
  todo?: string;
  until?: string;
  heat?: number;
  likes?: number;
  replies?: number;
  links: { label: string; url: string }[];
  // 推送方查过的依据: 走势, 判词, 点开后的只读详情 (#666); 服务端已按协议校验
  series?: FeedSeries;
  verdict?: FeedVerdict;
  detail?: ViewNode[];
  // 与你有关, 金句, 注意力分层 (#710, #663)
  why?: string;
  quote?: FeedQuote;
  attention?: FeedAttention;
  // 挂在主人哪件事上与依据 (#732)
  rel?: FeedRel;
  // 封面 (#874): 推送方给的 https 图; 没有时墙上按 走势 > 大字 画
  cover?: FeedCover;
  // 文章 (#896): form: article 且有正文; minutes 是服务端算好的阅读分钟; more 是短讯指向的文章 id
  article?: { body: string; minutes: number };
  more?: string;
  source: string;
  // 显示用时间: 原帖发布时间, 没有用消息时间
  time: number;
  ts: number;
  seq: number;
};

const count = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : undefined);
const atOf = (v: unknown): number => (typeof v === "number" ? v : typeof v === "string" ? Date.parse(v) || 0 : 0);

// 一条消息的 data.feed; 没有 feed 的旧格式消息整条当一项, 样式统一
const WAN = 10_000;

/** 计数: 一万以下原样, 以上写 "3.9万" (同安卓 countText)。 */
export function countText(n: number): string {
  return n < WAN ? String(n) : `${(n / WAN).toFixed(1).replace(/\.0$/, "")}万`;
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/** 月-日 补零 (同安卓 FeedDeep.stamps / feedTime): "12-06"。 */
export const monthDay = (d: Date): string => `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

/** 时:分 补零: "08:05"。 */
export const clock = (d: Date): string => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

/** 卡片上的时间 (同安卓 feedTime): 今年内 "12-06 14:03", 往年带年份。 */
export function feedTime(ms: number, now = Date.now()): string {
  const d = new Date(ms);
  const day = `${monthDay(d)} ${clock(d)}`;
  return d.getFullYear() === new Date(now).getFullYear() ? day : `${d.getFullYear()}-${day}`;
}

/** 卡片底部站点行的时间 (#727, 同安卓 feedCardTime): 今天只写 "14:03", 今年内跨天只写 "12-06", 往年 "2025-12-06"; 完整时刻悬停看 (feedTime)。 */
export function cardTime(ms: number, now = Date.now()): string {
  const d = new Date(ms);
  const n = new Date(now);
  if (d.getFullYear() !== n.getFullYear()) return `${d.getFullYear()}-${monthDay(d)}`;
  return d.getMonth() === n.getMonth() && d.getDate() === n.getDate() ? clock(d) : monthDay(d);
}

function entriesOf(m: Message): FeedEntry[] {
  const d = m.kind === "event" ? m.data : null;
  const feed = d?.feed;
  if (!feed) {
    const [title = "", ...rest] = textOf(m).split("\n");
    if (!title.trim() || feedIsRelease({ title, url: d?.url })) return [];
    return [{ key: `m:${m.id}`, title, url: d?.url, kind: TAG_OTHER, summary: rest.join("\n").trim() || undefined, links: [], source: m.source.name, time: m.ts, ts: m.ts, seq: m.seq }];
  }
  const source = feed.source || m.source.name;
  return feed.items.flatMap((o) => {
    if (!o.title?.trim() || feedIsRelease(o)) return [];
    const at = atOf(o.at);
    return [
      {
        key: o.id || o.url || `${source}:${o.title}`,
        title: o.title,
        url: o.url,
        site: o.site,
        kind: o.kind || TAG_OTHER,
        status: o.status && (FEED_STATUSES as readonly string[]).includes(o.status) ? o.status : undefined,
        summary: o.summary,
        todo: o.todo,
        until: o.until,
        heat: count(o.heat),
        likes: count(o.likes),
        replies: count(o.replies),
        links: o.links ?? [],
        ...(o.series ? { series: o.series } : {}),
        ...(o.verdict ? { verdict: o.verdict } : {}),
        ...(o.detail?.length ? { detail: o.detail } : {}),
        ...(o.why ? { why: o.why } : {}),
        ...(o.quote?.text ? { quote: o.quote } : {}),
        ...(o.attention && (FEED_ATTENTIONS as readonly string[]).includes(o.attention) ? { attention: o.attention } : {}),
        ...(o.rel ? { rel: o.rel } : {}),
        ...(o.cover ? { cover: o.cover } : {}),
        ...(feedIsArticle(o) ? { article: { body: o.body_md!, minutes: o.reading_minutes ?? feedReadingMinutes(o.body_md!) } } : {}),
        ...(o.more ? { more: o.more } : {}),
        source,
        time: at > 0 ? at : m.ts,
        ts: m.ts,
        seq: m.seq,
      },
    ];
  });
}

/** 群里的聊天 (人发的, 或引用了别的消息), 不是推送: 不上墙, 信息流页底部那一行与详情的 "群里聊这条" 读它 (#874)。 */
export const isFeedTalk = (m: Message): boolean => !(m.kind === "event" && m.data && (m.data as { feed?: unknown }).feed) && Boolean(m.by || m.reply);

/** 换了 id 再推的同一条 (#853 "还会出现重复"): 同站同标题算一条。 */
const sameKey = (e: Pick<FeedEntry, "title" | "site" | "source">): string => `${e.site || e.source}\n${e.title.replace(/\s+/g, "").toLowerCase()}`;

// 群里所有条目, 新的在前; 同 key (或同站同标题) 只留最新一次推送; 版本更新 (feedIsRelease) 与指令更新 (feedIsNotice, #18843) 不进流;
// 走势把同一条目历次推送的点接起来 (feedMergeSeries, #853 "至少给我近半年的趋势"), 推送方每次只给两个点也能看到长走势
export function feedEntries(messages: Message[]): FeedEntry[] {
  const all = [...messages]
    .filter((m) => !m.deleted && !isFeedTalk(m) && !feedIsNotice(m.source.id))
    .sort((a, b) => b.seq - a.seq)
    .flatMap(entriesOf);
  const history = new Map<string, FeedSeries[]>();
  const keep: FeedEntry[] = [];
  const seen = new Set<string>();
  for (const e of all) {
    if (e.series) history.set(e.key, [...(history.get(e.key) ?? []), e.series]);
    const twin = sameKey(e);
    if (seen.has(e.key) || seen.has(twin)) continue;
    seen.add(e.key).add(twin);
    keep.push(e);
  }
  return keep.map((e) => {
    const past = history.get(e.key);
    return past && past.length > 1 ? { ...e, series: feedMergeSeries(past) } : e;
  });
}

/** 父 Agent 给每件事的结论 (feed.heads, #732): 新推送的优先。 */
export function feedHeads(messages: Message[]): Map<string, string> {
  const live = messages.filter((m) => !m.deleted).sort((a, b) => b.seq - a.seq);
  return feedHeadsOf(live.map((m) => (m.kind === "event" ? m.data?.feed?.heads : undefined)));
}

export const labelOf = (tags: FeedTag[], id: string) => tags.find((t) => t.id === id)?.label ?? id;
