import { FEED_ASIDE_PEEK, FEED_ASIDE_TITLE, FEED_CHIP_INTERRUPTS, FEED_MOVED_TEXT, FEED_REL_KIND_TEXT, feedAsideSub, feedGroupMore, feedHomeChipText, feedHomeIsNew, feedHomeLine, feedHomeOverview, feedHomeSince, type FeedHome, type FeedHomeGroup } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Card } from "@hx/ui/ui/card";
import { ChevronDown, ChevronRight, ChevronUp, Eye, Folder, Lightbulb, Undo2 } from "lucide-react";
import type { ReactNode } from "react";
import { EXTERNAL } from "../../../core/constants";
import { cardTime, clock, monthDay, type FeedEntry } from "../../../core/feed-items";
import { TONE, tint } from "../../kit";

// 首屏编排 (切点 ui.feed.home 的 core:, #732 #731 方向 A): 分组规则在协议 feedHome, 这里只画; 同安卓 FeedHomeView.kt
// 顶上一行 (新增 N 条 + 概览: 要你处理 / 每件事 / 关系不大的, 各格只算新到的, 点了跳过去) → 打断卡 → 每件事 (组头可折叠, 默认露前几张, 其余收成标题行) → 关系不大的 (默认收起)
// 卡片由调用方给 (同一张 FeedCard)
const GOAL_ICON = { project: Folder, idea: Lightbulb } as const;
const SEP = " · ";
const NEW_TINT = 16;
export const FEED_NEW = "新";

export const sinceStamp = (ms: number): string => `${monthDay(new Date(ms))} ${clock(new Date(ms))}`;
/** 概览跳转的锚点 (组名可能带空格与箭头, 编一下)。 */
export const feedAnchor = (id: string): string => `feed-${encodeURIComponent(id)}`;

/** 卡片与标题行前的 "新" (上次打开之后到的)。 */
export function FeedNewMark() {
  return (
    <span className="shrink-0 rounded px-1 text-[11px] leading-4 font-medium text-sem-info" style={{ background: tint(TONE.info, NEW_TINT) }}>
      {FEED_NEW}
    </span>
  );
}

/** 顶上一行: 上次打开之后新增 N 条, 后面是概览 (要你处理 / 每件事 / 关系不大的, 写新到的条数), 点一格跳到那一段。 */
export function FeedHomeBar({ home, onJump }: { home: FeedHome<FeedEntry>; onJump: (id: string) => void }) {
  const chips = feedHomeOverview(home);
  return (
    <div className="col-span-full flex flex-wrap items-center gap-x-1.5 gap-y-1.5 rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground [&>svg]:size-3.5">
      <Eye />
      <span className="mr-1 text-foreground">{feedHomeSince(home, sinceStamp(home.since))}</span>
      {chips.map((c) => (
        <Button key={c.id} size="xs" variant="outline" onClick={() => onJump(c.id)} className={`h-6 rounded-full px-2 font-normal ${c.id === FEED_CHIP_INTERRUPTS && c.total ? "font-medium text-sem-warning" : c.fresh ? "text-foreground" : "text-muted-foreground"}`}>
          {feedHomeChipText(c)}
        </Button>
      ))}
    </div>
  );
}

/** 组头: 点整行折叠 / 展开这一组; 事的图标与名字, 右边条数; 下一行父 Agent 的结论或规则句。 */
export function FeedGroupHead({ g, folded, onFold }: { g: FeedHomeGroup<FeedEntry>; folded: boolean; onFold: (folded: boolean) => void }) {
  const Icon = GOAL_ICON[g.kind];
  return (
    <div id={feedAnchor(g.id)} className="col-span-full flex scroll-mt-2 flex-col gap-0.5 pt-2">
      <Button variant="ghost" aria-expanded={!folded} onClick={() => onFold(!folded)} className="h-auto w-full justify-start gap-1.5 !px-0 py-0.5 text-left text-sm font-semibold text-foreground [&_svg]:size-4 [&_svg]:shrink-0">
        {folded ? <ChevronRight className="text-muted-foreground" /> : <ChevronDown className="text-muted-foreground" />}
        <Icon aria-label={FEED_REL_KIND_TEXT[g.kind]} className="text-sem-info" />
        <span className="min-w-0 truncate">{g.goal}</span>
        <span className="ml-auto text-xs font-normal text-muted-foreground">
          {g.fresh > 0 && `${FEED_NEW} ${g.fresh}${SEP}`}
          {g.items.length} 条
        </span>
      </Button>
      {!folded && <p className="pl-5.5 text-sm break-words text-muted-foreground">{feedHomeLine(g)}</p>}
    </div>
  );
}

/** 一行标题 + 站点时间 (组里收起的那几条, 关系不大的收起时露的几条)。 */
function PeekRow({ e, since }: { e: FeedEntry; since: number }) {
  return (
    <p className="flex items-baseline gap-2 text-sm">
      {feedHomeIsNew(since, e.ts) && <FeedNewMark />}
      {e.url ? (
        <a href={e.url} {...EXTERNAL} className="min-w-0 flex-1 truncate text-foreground hover:underline">
          {e.title}
        </a>
      ) : (
        <span className="min-w-0 flex-1 truncate text-foreground">{e.title}</span>
      )}
      <span className="shrink-0 text-xs text-muted-foreground">
        {e.site || e.source}
        {SEP}
        {cardTime(e.time)}
      </span>
    </p>
  );
}

/** 组里没露的几条: 一张卡里列标题行, 底部 "还有 N 条" 展开成完整卡片。 */
export function FeedGroupRest({ items, since, onOpen }: { items: FeedEntry[]; since: number; onOpen: () => void }) {
  if (!items.length) return null;
  return (
    <Card className="gap-1.5 p-3">
      {items.slice(0, FEED_ASIDE_PEEK).map((e) => (
        <PeekRow key={e.key} e={e} since={since} />
      ))}
      <Button size="xs" variant="ghost" className="self-start" aria-expanded={false} onClick={onOpen}>
        <ChevronDown />
        {feedGroupMore(items.length)}
      </Button>
    </Card>
  );
}

/** 刚标关联错了的那条在原位置留的一行: "已移到关系不大的 · 撤销"。 */
export function FeedMovedRow({ e, onUndo }: { e: FeedEntry; onUndo: () => void }) {
  return (
    <div className="flex items-center gap-2 rounded-xl border border-dashed border-border px-3 py-2 text-sm text-muted-foreground">
      <span className="min-w-0 flex-1 truncate">
        {FEED_MOVED_TEXT}
        {SEP}
        <span className="text-foreground/70">{e.title}</span>
      </span>
      <Button size="xs" variant="ghost" onClick={onUndo}>
        <Undo2 />
        撤销
      </Button>
    </div>
  );
}

/** 关系不大的: 收起时一张卡露前几条标题与站点, 展开后头一行 + 完整卡片 (card 画)。 */
export function FeedAside({ items, since, open, onOpen, card }: { items: FeedEntry[]; since: number; open: boolean; onOpen: (open: boolean) => void; card: (e: FeedEntry) => ReactNode }) {
  if (!items.length) return null;
  const head = (
    <h3 className="flex items-center gap-1.5 text-sm text-foreground">
      <span className="font-semibold">{FEED_ASIDE_TITLE}</span>
      <span className="min-w-0 truncate text-xs text-muted-foreground">
        {SEP}
        {feedAsideSub(items.length)}
      </span>
      <Button size="xs" variant="ghost" className="ml-auto" aria-expanded={open} onClick={() => onOpen(!open)}>
        {open ? <ChevronUp /> : <ChevronDown />}
        {open ? "收起" : "展开"}
      </Button>
    </h3>
  );
  if (open)
    return (
      <>
        <div id={feedAnchor("aside")} className="col-span-full scroll-mt-2 pt-2">
          {head}
        </div>
        {items.map(card)}
      </>
    );
  return (
    <Card id={feedAnchor("aside")} className="col-span-full scroll-mt-2 gap-1.5 p-3">
      {head}
      {items.slice(0, FEED_ASIDE_PEEK).map((e) => (
        <PeekRow key={e.key} e={e} since={since} />
      ))}
    </Card>
  );
}
