// 信息流重构 (#853): 哪些条目不进流, 同一条目历次推送的走势怎么接成一条; 两端读同一份规则
import { feedSeriesTimes, type FeedItem, type FeedSeries } from "./feed";
import { MAX_VIEW_SPARK } from "./plugin-view";

// 版本更新 (主人: "很多版本更新, 我不知道为啥它会推送这个消息, 不要归类到信息流里面"): 发版页链接, 或标题里 "版本号 + 发布/更新" 一类字眼
const RELEASE_URL = /\/(releases?|changelog|release-notes)(\/|$|\?|#)|\/tags?\/v?\d/i;
const VERSION = /(^|[^\w.¥$€£])v?\d+\.\d+(\.\d+)*([-.]?(alpha|beta|rc|preview)\.?\d*)?(?![\w.%])/i;
const RELEASE_WORD = /发布|发版|更新|上线|推出|升级|版本|更新日志|released?|changelog|update|rolls? out|is out|now available/i;
const RELEASE_TITLE = /^(\[[^\]]+\]\s*)?(发布|新版本|版本更新)\b/;

/** 切点 feed.item.admit 的 core: 版本更新消息不进信息流; 有长文正文的不算 (那是主人要读的文章)。 */
export function feedIsRelease(it: Pick<FeedItem, "title" | "url" | "form" | "body_md">): boolean {
  if (it.form === "article" && it.body_md) return false;
  if (it.url && RELEASE_URL.test(it.url)) return true;
  if (RELEASE_TITLE.test(it.title)) return true;
  return VERSION.test(it.title) && RELEASE_WORD.test(it.title);
}

// 指令更新 (#18843 主人: "早先就说了不要展示指令更新的东西"): 服务端以 "指令更新" 身份 (server/src/agent-sync.ts NOTICE_SOURCE) 发进群的
// 专属指令已更新 / 已更新到专属指令 / 大版本提醒; 版本是哈希, 不长得像版本号, feedIsRelease 认不出, 按来源 id 认
export const FEED_NOTICE_SOURCES: readonly string[] = ["system:guide"];

/** 切点 feed.item.admit 的 core: 系统通知来源 (指令更新) 的消息不是推送, 不进信息流; 群聊里照常显示。 */
export function feedIsNotice(sourceId: string | undefined): boolean {
  return !!sourceId && FEED_NOTICE_SOURCES.includes(sourceId);
}

const DAY_MS = 86_400_000;
/** 价格讲解至少看近半年 (主人: "至少给我近半年的趋势")。 */
export const FEED_TREND_DAYS = 180;
export const FEED_TREND_RANGES = [
  { id: "30", label: "近 30 天", days: 30 },
  { id: "180", label: "近半年", days: FEED_TREND_DAYS },
  { id: "all", label: "全部", days: 0 },
] as const;
export type FeedTrendRange = (typeof FEED_TREND_RANGES)[number]["id"];

/**
 * 同一条目的历次推送 (新的在前) 接成一条走势: 有时刻的按时刻合并, 同一天只留最新一次的值, 超出上限丢最早的;
 * 新一次没有时刻 (只画形状) 时不合并, 照新的那条; 单位或币种对不上的旧推送不接。
 */
export function feedMergeSeries(list: FeedSeries[]): FeedSeries | undefined {
  const head = list[0];
  if (!head) return undefined;
  const headTimes = feedSeriesTimes(head);
  if (!headTimes) return head;
  const byDay = new Map<number, { t: number; v: number }>();
  for (const s of list) {
    if (s.unit !== head.unit || s.currency !== head.currency) continue;
    const times = feedSeriesTimes(s);
    if (!times) continue;
    s.values.forEach((v, i) => {
      const t = times[i]!;
      const day = Math.floor(t / DAY_MS);
      if (!byDay.has(day)) byDay.set(day, { t, v });
    });
  }
  const pts = [...byDay.values()].sort((a, b) => a.t - b.t).slice(-MAX_VIEW_SPARK);
  if (pts.length <= head.values.length) return head;
  const { from: _f, to: _t, ...rest } = head;
  return { ...rest, values: pts.map((p) => p.v), at: pts.map((p) => p.t) };
}

/** 走势按区间截一段 (至少留两个点); 没有时刻或区间是全部时原样。 */
export function feedSeriesRange(s: FeedSeries, days: number, now = Date.now()): FeedSeries {
  const times = feedSeriesTimes(s);
  if (!times || !days) return s;
  const since = now - days * DAY_MS;
  let i = times.findIndex((t) => t >= since);
  if (i < 0) i = times.length - 2;
  i = Math.min(Math.max(0, i), times.length - 2);
  if (i === 0) return s;
  const { from: _f, to: _t, ...rest } = s;
  return { ...rest, values: s.values.slice(i), at: times.slice(i) };
}

/** 走势跨了多少天 (没有时刻是 0)。 */
export function feedSeriesDays(s: FeedSeries): number {
  const t = feedSeriesTimes(s);
  return t ? Math.round((t.at(-1)! - t[0]!) / DAY_MS) : 0;
}
