import { FEED_DEEP_OPEN, FEED_LABEL_TEXT, FEED_STATUS_LABEL, feedBasisLabel, feedShape, type FeedTag } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Card } from "@hx/ui/ui/card";
import { Ban, Check, ChevronDown, ChevronUp, ExternalLink, Heart, Link as LinkIcon, MessageCircle, MoreHorizontal, Star, ThumbsDown, ThumbsUp } from "lucide-react";
import { useEffect, useRef } from "react";
import { EXTERNAL } from "../../../core/constants";
import { countText, feedTime, labelOf, type FeedEntry } from "../../../core/feed-items";
import { feedSignals } from "../../../core/feed-signals";
import { shownStatus } from "../../../core/feed-signals-model";
import { KIT_BADGE } from "../../kit";
import { FeedDetail, SeriesMini } from "./FeedDetail";
import { AlertHead, DeepMark, FeedQuoteBlock, FeedTodo, FeedWhy, shapeFrame, VerdictLine } from "./FeedShape";
import type { FeedActions } from "./feed-actions";

const STATUS_DOT = { ok: "success", go: "info", doubt: "warning", dead: "muted" } as const;
const SHOWN_LINKS = 2;

// 一条推送 (切点 ui.feed.card); 判词是 ui.feed.verdict, 迷你走势是 ui.feed.series (#666)。Web 的 withPoint 属于 #578 P4, 落地时按这些 id 包上
// 内容顺序两端一致 (#663): 标题 → 与你有关 → 金句 (带楼层) → 站点与时间; 判词在标题下一行, 不挤窄标题
// 展开开关只有底部一个 ("详情" / 深读卡的 "依据"); 展开后标题行吸顶并多一个收起, 读到哪里都能收起
// 打断卡: 描边 + 要你处理, "要做" 是唯一动作, 不给 用过了 / 标失效 (同安卓); 深读卡: 左侧色条, 底部 "读原文" 直接去原站 (#663 不做二次总结)
// 右键与悬停 ⋯ 是同一份反馈菜单 (#678, feed-actions.tsx); 打开原帖, 链接与展开详情记一次 "打开过"; 刚标噪音的淡出后离开列表
// 没有 act 是只读的示例 (接入弹窗的模板示例产物, #705): 同一张卡, 不给收藏, 菜单, 反馈按钮与展开, 也不写时间 (演示数据没有发布时刻), 与安卓 readOnly 同
export function FeedCard({ e, group, tags, open, onOpen, act }: { e: FeedEntry; group: string; tags: FeedTag[]; open: boolean; onOpen: (open: boolean) => void; act?: FeedActions }) {
  const ref = useRef<HTMLDivElement>(null);
  const sample = !act;
  const shape = feedShape(e);
  const alert = shape === "interrupt";
  const judged = shape === "verdict" && e.verdict;
  const deepCard = shape === "deep";
  const expandable = !sample && Boolean(e.series || e.verdict?.note || e.detail);
  const source = deepCard ? (e.url ?? e.links[0]?.url) : undefined;
  // 深读卡的原站链接已在底部 "读原文", 右下不再重复
  const links = source && !e.url ? e.links.slice(1) : e.links;
  // 深链接打开时滚到这张卡
  useEffect(() => {
    if (open) ref.current?.scrollIntoView({ block: "nearest" });
  }, [open]);
  const f = feedSignals.get(group, e.key);
  const status = shownStatus(e.status, f);
  const used = f.state === "used";
  const star = f.state === "fav";
  const mine = f.state === "dead";
  const seen = () => act?.opened(e.key);
  const expand = (v: boolean) => {
    if (v) seen();
    onOpen(v);
  };
  const title = e.url ? (
    <a href={e.url} {...EXTERNAL} className="hover:underline" onClick={seen}>
      {e.title}
    </a>
  ) : (
    e.title
  );
  const more = links.length - SHOWN_LINKS;
  const feedback = act && !alert;
  return (
    <Card ref={ref} data-shape={shape} onContextMenu={act?.open(e)} style={shapeFrame(shape)} className={`group/card flex flex-col gap-2 p-3 transition-opacity duration-300 motion-reduce:transition-none ${open ? "col-span-full" : ""} ${act?.leaving(e.key) ? "opacity-0" : used || status === "dead" ? "opacity-60" : ""}`}>
      {alert && <AlertHead until={e.until} />}
      <div className={`flex items-start gap-2 ${open ? "sticky top-0 z-10 -mx-3 -mt-3 rounded-t-xl border-b border-border bg-card px-3 pt-3 pb-2" : ""}`}>
        {deepCard && <DeepMark />}
        <h4 className={`min-w-0 flex-1 font-semibold break-words text-foreground ${judged ? "text-[15px] leading-snug" : "text-sm"}`}>{title}</h4>
        {act && (
          <>
            <Button size="icon-xs" variant="ghost" aria-label="条目菜单" onClick={act.openFrom(e)} className="opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100">
              <MoreHorizontal />
            </Button>
            <Button size="icon-xs" variant="ghost" aria-label={star ? "取消收藏" : "收藏"} aria-pressed={star} onClick={() => act.toggleState(e.key, "fav")}>
              <Star className={star ? "fill-current text-warning" : ""} />
            </Button>
          </>
        )}
        {open && (
          <Button size="icon-xs" variant="ghost" aria-label="收起详情" aria-expanded title="收起" onClick={() => expand(false)}>
            <ChevronUp />
          </Button>
        )}
      </div>
      {judged && <VerdictLine v={judged} note={!open} />}
      <div className="flex flex-wrap items-center gap-1 empty:hidden">
        <Badge variant="secondary">{labelOf(tags, e.kind)}</Badge>
        {status && (
          <Badge variant="outline" dot={STATUS_DOT[status]}>
            {FEED_STATUS_LABEL[status]}
          </Badge>
        )}
        {e.until && !alert && <Badge variant="outline">截止 {e.until}</Badge>}
        {f.label && (
          <Badge variant="outline" title={f.note}>
            {f.label === "useful" ? <ThumbsUp /> : <ThumbsDown />}
            {FEED_LABEL_TEXT[f.label]}
          </Badge>
        )}
        {e.verdict && !judged && (
          <Badge variant="outline" dot={KIT_BADGE[e.verdict.tone ?? "default"]}>
            {e.verdict.text}
          </Badge>
        )}
      </div>
      {e.why && <FeedWhy text={e.why} />}
      {e.quote && <FeedQuoteBlock q={e.quote} />}
      {e.summary && <p className={`${e.why || e.quote || alert ? "line-clamp-2" : "line-clamp-4"} text-sm break-words whitespace-pre-wrap text-muted-foreground`}>{e.summary}</p>}
      {e.todo && <FeedTodo text={e.todo} alert={alert} />}
      {e.series && !open && <SeriesMini s={e.series} verdict={e.verdict} />}
      {open && <FeedDetail itemKey={e.key} series={e.series} verdict={e.verdict} detail={e.detail} />}
      <div className="mt-auto flex items-center gap-3 text-xs text-muted-foreground [&_svg]:size-3.5">
        <span>
          {e.site || e.source}
          {!sample && ` · ${feedTime(e.time)}`}
        </span>
        {e.heat !== undefined && (
          <span className="flex items-center gap-0.5 opacity-70">
            <Heart />
            {countText(e.heat)}
          </span>
        )}
        {e.likes !== undefined && (
          <span className="flex items-center gap-0.5 opacity-70">
            <ThumbsUp />
            {countText(e.likes)}
          </span>
        )}
        {e.replies !== undefined && (
          <span className="flex items-center gap-0.5 opacity-70">
            <MessageCircle />
            {countText(e.replies)}
          </span>
        )}
        <span className="ml-auto flex min-w-0 items-center gap-2">
          {links.slice(0, SHOWN_LINKS).map((l) => (
            <a key={l.url} href={l.url} {...EXTERNAL} className="flex min-w-0 items-center gap-0.5 text-brand hover:underline" onClick={seen}>
              <LinkIcon />
              <span className="truncate">{l.label}</span>
            </a>
          ))}
          {more > 0 && <span title={links.slice(SHOWN_LINKS).map((l) => l.label).join("\n")}>另 {more} 个链接</span>}
        </span>
      </div>
      {(feedback || expandable || source) && (
        <div className="flex items-center gap-1">
          {feedback && (
            <>
              <Button size="xs" variant={used ? "secondary" : "ghost"} onClick={() => act.toggleState(e.key, "used")}>
                <Check />
                {used ? "已用过" : "用过了"}
              </Button>
              <Button size="xs" variant={mine ? "secondary" : "ghost"} onClick={() => act.toggleState(e.key, "dead")}>
                <Ban />
                {mine ? "已标失效" : "标失效"}
              </Button>
            </>
          )}
          <span className="ml-auto flex items-center gap-1">
            {expandable && (
              <Button size="xs" variant="ghost" aria-expanded={open} onClick={() => expand(!open)}>
                {open ? <ChevronUp /> : <ChevronDown />}
                {open ? "收起" : deepCard ? feedBasisLabel(e.detail?.length ?? 0) : "详情"}
              </Button>
            )}
            {source && (
              <Button size="xs" variant="secondary" asChild>
                <a href={source} {...EXTERNAL} onClick={seen}>
                  <ExternalLink />
                  {FEED_DEEP_OPEN}
                </a>
              </Button>
            )}
          </span>
        </div>
      )}
    </Card>
  );
}
