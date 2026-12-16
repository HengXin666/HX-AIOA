import { FEED_ASIDE_PEEK, FEED_ASIDE_TITLE, FEED_REL_KIND_TEXT, feedAsideSub, feedHomeCounts, feedHomeLine, feedHomeSince, type FeedHome, type FeedHomeGroup } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Card } from "@hx/ui/ui/card";
import { ChevronDown, ChevronUp, Eye, FolderGit2, Lightbulb } from "lucide-react";
import type { ReactNode } from "react";
import { EXTERNAL } from "../../../core/constants";
import { cardTime, clock, monthDay, type FeedEntry } from "../../../core/feed-items";

// 首屏编排 (切点 ui.feed.home 的 core:, #732 #731 方向 A): 分组规则在协议 feedHome, 这里只画; 同安卓 FeedHomeView.kt
// 顶上一行 → 打断卡 → 每件事 (组头一句 + 卡片) → 顺便看看 (默认收起, 露前几条标题); 卡片由调用方给 (同一张 FeedCard)
const GOAL_ICON = { project: FolderGit2, idea: Lightbulb } as const;
const SEP = " · ";

export const sinceStamp = (ms: number): string => `${monthDay(new Date(ms))} ${clock(new Date(ms))}`;

/** 顶上一行: 上次打开之后新增 N 条, 再列 要你处理 / 挂在你的事上 / 顺便。 */
export function FeedHomeBar({ home }: { home: FeedHome<FeedEntry> }) {
  const counts = feedHomeCounts(home);
  return (
    <p className="col-span-full flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground [&_svg]:size-3.5">
      <Eye />
      <span className="text-foreground">{feedHomeSince(home, sinceStamp(home.since))}</span>
      {counts.map((c, i) => (
        <span key={c} className={i === 0 && home.interrupts.length ? "font-medium text-sem-warning" : undefined}>
          {c}
        </span>
      ))}
    </p>
  );
}

/** 组头: 事的图标与名字, 右边条数; 下一行父 Agent 的结论或规则句。 */
export function FeedGroupHead({ g }: { g: FeedHomeGroup<FeedEntry> }) {
  const Icon = GOAL_ICON[g.kind];
  return (
    <div className="col-span-full flex flex-col gap-0.5 pt-2">
      <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground [&_svg]:size-4 [&_svg]:text-sem-info">
        <Icon aria-label={FEED_REL_KIND_TEXT[g.kind]} />
        <span className="min-w-0 truncate">{g.goal}</span>
        <span className="ml-auto text-xs font-normal text-muted-foreground">{g.items.length} 条</span>
      </h3>
      <p className="text-sm break-words text-muted-foreground">{feedHomeLine(g)}</p>
    </div>
  );
}

/** 顺便看看: 收起时一张卡露前几条标题与站点, 展开后头一行 + 完整卡片 (card 画)。 */
export function FeedAside({ items, open, onOpen, card }: { items: FeedEntry[]; open: boolean; onOpen: (open: boolean) => void; card: (e: FeedEntry) => ReactNode }) {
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
        <div className="col-span-full pt-2">{head}</div>
        {items.map(card)}
      </>
    );
  return (
    <Card className="col-span-full gap-1.5 p-3">
      {head}
      {items.slice(0, FEED_ASIDE_PEEK).map((e) => (
        <p key={e.key} className="flex items-baseline gap-3 text-sm">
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
      ))}
    </Card>
  );
}
