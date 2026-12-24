import { feedSeriesDrawable, feedSeriesStats, feedValueText, type FeedSeries } from "@hx-aioa/protocol";
import { CoverCard } from "@hx/ui/ui/cover-card";
import { TextCover, TrendCover } from "@hx/ui/data";
import { useState } from "react";
import { cardTime, countText, type FeedEntry } from "../../../core/feed-items";

// 墙上一张卡 (#874 #853, 切点 ui.feed.card): 同一比例的封面 + 两行标题 + "来源 · 时间 · 一个数字", 没有别的层 (不放标签, 徽章, 判词, 关联, 按钮);
// core: 封面按 图 > 走势 > 大字 选 (feedCoverKind); 文章 (#896) 封面左下一枚 "文章 · N 分钟", 点了进阅读页; 图片加载失败换成大字封面; 整卡是一个按钮, 点了打开详情 (FeedDetail); 文章卡给 href, 整卡是链接 (中键开新标签页)
// 没有 onOpen 是只读示例 (接入弹窗的模板示例产物, #705): 同一张卡, 不写时间 (演示数据没有发布时刻)
export type FeedCoverKind = "image" | "trend" | "text";
/** 墙上每张卡同一个封面比例 (#853 对齐): 图裁切铺满, 走势与大字封面同高。 */
export const FEED_COVER_ASPECT = 16 / 10;

// 走势点不够 (#1151, 少于 FEED_SERIES_MIN, 接口现在拒收, 只剩库里的旧数据) 不画走势封面, 当大字封面, 不画假图
export const feedCoverKind = (e: Pick<FeedEntry, "cover" | "series">, broken = false): FeedCoverKind => (e.cover && !broken ? "image" : feedSeriesDrawable(e.series) ? "trend" : "text");

/** 走势行数据: 与详情的 AreaTrend 吃同一份。 */
export const seriesRows = (s: FeedSeries) => s.values.map((v, i) => ({ i, v }));

/** 元信息只留一个数字: 热度 > 点赞 > 评论 (都没有就不写)。 */
export function feedStat(e: Pick<FeedEntry, "heat" | "likes" | "replies">): string | undefined {
  if (e.heat !== undefined) return `${countText(e.heat)} 热度`;
  if (e.likes !== undefined) return `${countText(e.likes)} 赞`;
  if (e.replies !== undefined) return `${countText(e.replies)} 评论`;
  return undefined;
}

export const feedMeta = (e: FeedEntry, sample = false): string[] => [e.site || e.source, ...(sample ? [] : [cardTime(e.time)]), ...(feedStat(e) ? [feedStat(e)!] : [])];

// 大字封面写这条的重点, 不重复下面的标题 (#853 "简洁有重点"): 判词 > 要做 > 摘要第一句 > 标题
const SENTENCE = /^[^。!?！？\n]{6,60}[。!?！？]?/;
export function feedPoint(e: Pick<FeedEntry, "title" | "summary" | "todo" | "verdict">): string {
  if (e.verdict) return e.verdict.note ? `${e.verdict.text}: ${e.verdict.note}` : e.verdict.text;
  if (e.todo) return e.todo;
  const first = e.summary?.trim().match(SENTENCE)?.[0];
  return first && first !== e.title ? first : e.title;
}

/** 封面本身; 墙上与详情左栏共用 (详情里的走势另画带坐标的大图)。 */
export function FeedCover({ e, kind }: { e: FeedEntry; kind: FeedCoverKind }) {
  if (kind === "trend" && e.series) {
    const s = e.series;
    return <TrendCover value={feedValueText(s, feedSeriesStats(s).last)} caption={[s.label, e.site].filter(Boolean).join(" · ") || undefined} data={seriesRows(s)} x="i" y="v" />;
  }
  // 文章卡左下已有 "文章 · N 分钟" 角标 (#1151 两者叠在一起看不清), 来源只写在卡片元信息行
  return <TextCover title={feedPoint(e)} caption={e.article ? undefined : e.site || e.source} aspect={FEED_COVER_ASPECT} />;
}

export function FeedCard({ e, onOpen, href, dim }: { e: FeedEntry; onOpen?: () => void; href?: string; dim?: boolean }) {
  const [broken, setBroken] = useState(false);
  const kind = feedCoverKind(e, broken);
  const cover = kind === "image" ? <img src={e.cover!.url} alt={e.cover!.alt ?? ""} loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} /> : <FeedCover e={e} kind={kind} />;
  return (
    <CoverCard
      data-feed-card={e.key}
      cover={cover}
      aspect={FEED_COVER_ASPECT}
      overlay={e.article ? `文章 · ${e.article.minutes} 分钟` : undefined}
      title={e.title}
      meta={feedMeta(e, !onOpen && !href)}
      href={href}
      onClick={href ? undefined : onOpen}
      className={dim ? "opacity-60" : undefined}
    />
  );
}
