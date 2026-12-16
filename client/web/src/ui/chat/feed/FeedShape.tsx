import { FEED_SHAPE_LABEL, feedSeriesStats, type FeedLink, type FeedQuote, type FeedSeries, type FeedShape, type FeedVerdict } from "@hx-aioa/protocol";
import { Activity, BellRing, BookOpen, ListChecks, Quote, Target } from "lucide-react";
import { KIT_TEXT, TONE, tint } from "../../kit";

// 卡片按注意力分层的小件 (#710, #663): 与你有关, 金句, 判词, 打断卡的头与要做, 深读的色条与标记; 两端同一张表 (协议 feedShape)
const ALERT_TINT = 6;
const VERDICT_TINT = 14;
const DEEP_BAR = 3;
const TODO_TINT = 10;

/** 外框: 打断卡语气色描边 + 极淡底; 深读卡左侧色条 (与一眼卡在外形上拉开, 同安卓 feedShapeFrame); 别的样子不加。 */
export function shapeFrame(shape: FeedShape) {
  if (shape === "interrupt") return { borderColor: TONE.warning, background: tint(TONE.warning, ALERT_TINT) };
  if (shape === "deep") return { borderLeftWidth: DEEP_BAR, borderLeftColor: TONE.info };
  return undefined;
}

/** 打断卡顶上一行: 铃铛 + "要你处理", 截止写在后面。 */
export function AlertHead({ until }: { until?: string }) {
  return (
    <p className="flex items-center gap-1.5 text-xs font-medium text-sem-warning [&_svg]:size-3.5">
      <BellRing />
      {FEED_SHAPE_LABEL.interrupt}
      {until && <span className="font-normal text-muted-foreground">· 截止 {until}</span>}
    </p>
  );
}

/** 判断卡标题下一行: 判词大字 (语气色淡底) + 理由, 标题占满整行不被挤窄。 */
export function VerdictLine({ v, note }: { v: FeedVerdict; note: boolean }) {
  const tone = v.tone ?? "default";
  return (
    <div className="flex items-start gap-2">
      <span className={`shrink-0 rounded-md px-2 py-1 text-base leading-none font-semibold ${KIT_TEXT[tone] || "text-foreground"}`} style={{ background: tint(TONE[tone === "default" ? "muted" : tone], VERDICT_TINT) }}>
        {v.text}
      </span>
      {note && v.note && <p className="line-clamp-2 min-w-0 pt-0.5 text-sm text-foreground">{v.note}</p>}
    </div>
  );
}

/** 卡片内的行距按层: 一眼卡紧凑 (一屏多看几条), 打断与深读宽松些; 同安卓 feedShapeGap。 */
export const ShapeGap: Record<FeedShape, string> = { interrupt: "gap-2.5", trend: "gap-2", verdict: "gap-2", deep: "gap-2.5", brief: "gap-1.5" };

/** 走势卡标题前的走势标记, 颜色跟变化 (涨 warning, 跌 success, 平 muted), 同安卓 FeedTrendMark。 */
export function TrendMark({ s }: { s: FeedSeries }) {
  const ch = feedSeriesStats(s).change;
  const tone = ch > 0 ? "text-sem-warning" : ch < 0 ? "text-sem-success" : "text-muted-foreground";
  return <Activity aria-label={FEED_SHAPE_LABEL.trend} className={`mt-0.5 size-4 shrink-0 ${tone}`} />;
}

/** 卡片右下的链接: 第一个链接名, 多个时 "等 N 个链接" (同安卓 linkChipText)。 */
export function linkChipText(links: FeedLink[]): string | null {
  const first = links[0];
  if (!first) return null;
  return links.length > 1 ? `${first.label} 等 ${links.length} 个链接` : first.label;
}

/** 深读卡标题前的书本: 一眼扫过就知道这条值得点开读原文。 */
export function DeepMark() {
  return <BookOpen aria-label={FEED_SHAPE_LABEL.deep} className="mt-0.5 size-4 shrink-0 text-sem-info" />;
}

/** 与你有关: 标题下第一句 (#663 卡片顺序 标题 → 与你有关 → 金句 → 来源)。 */
export function FeedWhy({ text }: { text: string }) {
  return (
    <p className="flex gap-1.5 text-sm break-words text-foreground [&_svg]:mt-0.5 [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-sem-info">
      <Target />
      <span>
        <span className="text-muted-foreground">与你有关 </span>
        {text}
      </span>
    </p>
  );
}

/** 金句: 引用块, 出处 (楼层) 写在下面。 */
export function FeedQuoteBlock({ q }: { q: FeedQuote }) {
  return (
    <figure className="flex gap-2 rounded-md border-l-2 border-border py-0.5 pl-2.5 [&_svg]:mt-0.5 [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-muted-foreground">
      <Quote />
      <div className="flex min-w-0 flex-col gap-0.5">
        <blockquote className="text-sm break-words text-foreground">{q.text}</blockquote>
        {q.where && <figcaption className="text-xs text-muted-foreground">{q.where}</figcaption>}
      </div>
    </figure>
  );
}

/** 要做: 带勾选图标的动作块 (两端同); 打断卡里是唯一的动作, 语气色淡底加粗, 别的卡中性淡底。 */
export function FeedTodo({ text, alert }: { text: string; alert: boolean }) {
  return (
    <p
      className={`flex items-start gap-1.5 rounded-md px-2.5 py-2 text-foreground [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0 ${alert ? "text-sm font-medium [&_svg]:text-sem-warning" : "text-[13px] [&_svg]:text-sem-info"}`}
      style={{ background: alert ? tint(TONE.warning, VERDICT_TINT) : tint(TONE.muted, TODO_TINT) }}
    >
      <ListChecks />
      {text}
    </p>
  );
}
