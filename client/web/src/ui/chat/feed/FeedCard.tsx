import { FEED_DEEP_OPEN, FEED_LABEL_TEXT, FEED_STATUS_LABEL, feedShape, type FeedTag } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Card } from "@hx/ui/ui/card";
import { CalendarDays, ChevronRight, ExternalLink, Heart, Link as LinkIcon, MessageCircle, MoreHorizontal, Star, ThumbsDown, ThumbsUp } from "lucide-react";
import { useRef, type MouseEvent } from "react";
import { EXTERNAL } from "../../../core/constants";
import { cardTime, countText, feedTime, labelOf, type FeedEntry } from "../../../core/feed-items";
import { feedSignals } from "../../../core/feed-signals";
import { shownStatus } from "../../../core/feed-signals-model";
import { KIT_BADGE } from "../../kit";
import { FeedDetail, SeriesMini } from "./FeedDetail";
import { FeedNewMark } from "./FeedHome";
import { FeedRelBlock } from "./FeedRel";
import { AlertHead, DeepMark, FeedQuoteBlock, FeedTodo, FeedWhy, linkChipText, shapeFrame, ShapeGap, TrendMark, VerdictLine } from "./FeedShape";
import type { FeedActions } from "./feed-actions";

const STATUS_DOT = { ok: "success", go: "info", doubt: "warning", dead: "muted" } as const;
export const FEED_DETAIL_OPEN = "详情";

// 一条推送 (切点 ui.feed.card); 判词是 ui.feed.verdict, 迷你走势是 ui.feed.series (#666)。Web 的 withPoint 属于 #578 P4, 落地时按这些 id 包上
// 内容顺序两端一致 (#663): 标题 → 与你有关 → 金句 (带楼层) → 站点与时间; 判词在标题下一行, 不挤窄标题
// 一层看全 (#851 盲审): 卡片外面直接平铺全文, 判词理由, 关联与每条依据 (切点 ui.feed.rel), 不再有 "详情" 二次展开与依据下拉;
// 有走势大图或详情节点的, 整卡点进详情页 (page, 切点 ui.feed.expand 记在地址), 底部 "详情 ›" 是同一个入口
// 打断卡: 描边 + 要你处理, "要做" 是唯一动作; 走势卡: 标题前走势标记; 深读卡: 左侧色条 + 书本, 底部 "读原文" 直接去原站 (#663 不做二次总结); 一眼卡更紧凑
// 反馈 (有用 / 噪音… / 收藏 / 用过了 / 标失效) 两端都只在同一份菜单里: Web 右键与悬停 ⋯, 安卓长按 (#678, context-menu.md, feed-actions.tsx); 收藏另有星标快捷;
// 打开原帖, 链接与进详情记一次 "打开过"; 刚标噪音的淡出后离开列表
// 截止写在底部站点行 (日历图标), 多个链接收成 "第一个 等 N 个链接", 两端同
// 首屏 (#732): fresh 标题前标 "新" (上次打开之后到的), grouped 在组里 (关联胶囊不重复事名), wide 占满一行 (打断卡, 组里只有一张的卡)
// 没有 act 是只读的示例 (接入弹窗的模板示例产物, #705): 同一张卡, 不给收藏, 菜单, 反馈按钮与详情, 也不写时间 (演示数据没有发布时刻), 与安卓 readOnly 同
export function FeedCard({ e, group, tags, page, onOpen, act, fresh, grouped, wide }: { e: FeedEntry; group: string; tags: FeedTag[]; page?: boolean; onOpen: (open: boolean) => void; act?: FeedActions; fresh?: boolean; grouped?: boolean; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const sample = !act;
  const shape = feedShape(e);
  const alert = shape === "interrupt";
  const judged = shape === "verdict" && e.verdict;
  const deepCard = shape === "deep";
  // 详情页只多走势大图与详情节点; 别的内容卡片上已全露, 不给入口
  const deeper = !sample && !page && Boolean(e.series || e.detail?.length);
  const source = deepCard ? (e.url ?? e.links[0]?.url) : undefined;
  // 深读卡的原站链接已在底部 "读原文", 右下不再重复
  const links = source && !e.url ? e.links.slice(1) : e.links;
  const f = feedSignals.get(group, e.key);
  const status = shownStatus(e.status, f);
  const used = f.state === "used";
  const star = f.state === "fav";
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
  const chip = linkChipText(links);
  // 点卡片空白处 = 进详情页 (链接, 按钮, 选中文字时不算)
  const tapCard = (ev: MouseEvent) => {
    if (!deeper || (ev.target as HTMLElement).closest("a,button,[data-kit-spark]") || String(getSelection() ?? "")) return;
    expand(true);
  };
  return (
    <Card ref={ref} data-shape={shape} onContextMenu={act?.open(e)} onClick={tapCard} style={shapeFrame(shape)} data-feed-card={e.key} className={`group/card flex min-w-0 flex-col ${ShapeGap[shape]} p-3 ${deeper ? "cursor-pointer hover:border-foreground/20" : ""} transition-opacity duration-300 motion-reduce:transition-none ${page || wide ? "col-span-full" : ""} ${act?.leaving(e.key) ? "opacity-0" : used || status === "dead" ? "opacity-60" : ""}`}>
      {alert && <AlertHead until={e.until} />}
      <div className="flex items-start gap-2">
        {fresh && <span className="mt-0.5"><FeedNewMark /></span>}
        {deepCard && <DeepMark />}
        {shape === "trend" && e.series && <TrendMark s={e.series} verdict={e.verdict} />}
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
      </div>
      {judged && <VerdictLine v={judged} note={!page} />}
      <div className="flex flex-wrap items-center gap-1 empty:hidden">
        <Badge variant="secondary">{labelOf(tags, e.kind)}</Badge>
        {status && (
          <Badge variant="outline" dot={STATUS_DOT[status]}>
            {FEED_STATUS_LABEL[status]}
          </Badge>
        )}
        {used && <Badge variant="outline">用过了</Badge>}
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
      {e.rel ? <FeedRelBlock rel={e.rel} wrong={f.rel === "wrong"} grouped={grouped} onWrong={act && (() => act.toggleRel(e.key))} /> : e.why && <FeedWhy text={e.why} />}
      {e.quote && <FeedQuoteBlock q={e.quote} />}
      {e.summary && <p className="text-sm break-words whitespace-pre-wrap text-muted-foreground">{e.summary}</p>}
      {e.todo && <FeedTodo text={e.todo} alert={alert} />}
      {e.series && !page && <SeriesMini s={e.series} verdict={e.verdict} />}
      {page && <FeedDetail itemKey={e.key} series={e.series} verdict={e.verdict} detail={e.detail} />}
      <div className="mt-auto flex items-center gap-3 text-xs text-muted-foreground [&_svg]:size-3.5">
        <span>
          {e.site || e.source}
          {!sample && (
            <>
              {" · "}
              <time dateTime={new Date(e.time).toISOString()} title={feedTime(e.time)}>
                {cardTime(e.time)}
              </time>
            </>
          )}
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
        {e.until && !alert && (
          <span className="flex items-center gap-0.5">
            <CalendarDays />
            截止 {e.until}
          </span>
        )}
        {chip && (
          <a href={links[0]!.url} {...EXTERNAL} title={links.map((l) => l.label).join("\n")} className="ml-auto flex max-w-[45%] min-w-0 items-center gap-0.5 text-brand hover:underline" onClick={seen}>
            <LinkIcon />
            <span className="truncate">{chip}</span>
          </a>
        )}
      </div>
      {(deeper || source) && (
        <div className="flex items-center justify-end gap-1">
          {deeper && (
            <Button size="xs" variant="ghost" onClick={() => expand(true)} data-feed-detail-open="">
              {FEED_DETAIL_OPEN}
              <ChevronRight />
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
        </div>
      )}
    </Card>
  );
}
