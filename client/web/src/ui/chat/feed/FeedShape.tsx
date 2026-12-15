import { FEED_SHAPE_LABEL, type FeedItem, type FeedQuote, type FeedShape, type FeedVerdict } from "@hx-aioa/protocol";
import { BellRing, BookOpen, ListChecks, Quote, Target } from "lucide-react";
import { KIT_TEXT, TONE, tint } from "../../kit";

// 卡片按注意力分层的小件 (#710, #663): 与你有关, 金句, 判词大字, 打断卡的头与要做, 深读的依据数; 两端同一张表 (协议 feedShape)
const ALERT_TINT = 6;
const VERDICT_TINT = 14;

/** 打断卡的外框: 语气色描边 + 极淡底, 别的样子不加。 */
export const shapeFrame = (shape: FeedShape) => (shape === "interrupt" ? { borderColor: TONE.warning, background: tint(TONE.warning, ALERT_TINT) } : undefined);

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

/** 判断卡标题左边的判词大字, 语气色淡底。 */
export function VerdictMark({ v }: { v: FeedVerdict }) {
  const tone = v.tone ?? "default";
  return (
    <span className={`shrink-0 rounded-md px-2 py-1 text-base leading-none font-semibold ${KIT_TEXT[tone] || "text-foreground"}`} style={{ background: tint(TONE[tone === "default" ? "muted" : tone], VERDICT_TINT) }}>
      {v.text}
    </span>
  );
}

/** 判断卡标题下一行理由 (判词的 note), 一行露出, 点开看全。 */
export function VerdictNote({ v }: { v: FeedVerdict }) {
  if (!v.note) return null;
  return <p className="line-clamp-2 text-sm text-foreground">{v.note}</p>;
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

/** 要做: 打断卡里是唯一的动作, 语气色加粗; 别的卡照旧一行小字。 */
export function FeedTodo({ text, alert }: { text: string; alert: boolean }) {
  if (!alert) return <p className="text-xs text-foreground">要做: {text}</p>;
  return (
    <p className="flex items-start gap-1.5 rounded-md px-2.5 py-2 text-sm font-medium text-foreground [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-sem-warning" style={{ background: tint(TONE.warning, VERDICT_TINT) }}>
      <ListChecks />
      {text}
    </p>
  );
}

/** 深读卡底部的开关文字: "深读 · N 段依据"; 没有详情节点时只写 "深读"。 */
export function deepLabel(it: Pick<FeedItem, "detail">): string {
  const n = it.detail?.length ?? 0;
  return n ? `${FEED_SHAPE_LABEL.deep} · ${n} 段依据` : FEED_SHAPE_LABEL.deep;
}

export const DeepIcon = BookOpen;
