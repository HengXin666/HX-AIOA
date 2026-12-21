import { feedPct, feedSeriesStats, feedSeriesTimes, feedValueText, type ChatMeta, type FeedSeries } from "@hx-aioa/protocol";
import { AreaTrend } from "@hx/ui/data";
import { Button } from "@hx/ui/ui/button";
import { Separator } from "@hx/ui/ui/separator";
import { ChevronDown, ChevronUp, ExternalLink, Star, ThumbsDown } from "lucide-react";
import { useEffect } from "react";
import { EXTERNAL } from "../../../core/constants";
import { chats, textOf, type Message } from "../../../core/chats";
import { clock, feedTime, monthDay, type FeedEntry } from "../../../core/feed-items";
import { feedOpen } from "../../../core/feed-open";
import { ARTICLE_SEG } from "../../../core/feed-expand";
import { link } from "../../../app/router";
import { feedSignals } from "../../../core/feed-signals";
import { Composer } from "../../Composer";
import { KitOverlay } from "../../kit";
import { StaticNodes } from "../../pview/PluginView";
import { feedCoverKind } from "./FeedCard";
import type { FeedActions } from "./feed-actions";

// 短讯详情 (#874, 切点 ui.feed.detail): 对话框, 左边视觉主体放大 (图, 或带坐标的 AreaTrend), 右边一层看全, 没有任何折叠;
// core: 左视觉右正文; 没有图也没有走势时只有正文一栏。↑ ↓ 或 J / K 换上下条 (输入框里不算), 底部写下一条是什么
// 同一件事有长文 (more) 时正文下多一行 "长文: 标题" (#896);
// "群里聊这条": 本群引用这条发的消息; 输入框发出的消息引用这一批推送, 正文第一行带上这条的标题, 聊天视图里看得出在聊哪条
const DAY_MS = 86_400_000;
const QUOTE = "> ";
const CHART_H = 420;
const LOW = "最低";
const HIGH = "最高";

/** 走势横轴标签: 跨两天以上写月-日, 否则写时:分; 没有时刻写序号。 */
function stamps(s: FeedSeries): string[] {
  const t = feedSeriesTimes(s);
  if (!t) return s.values.map((_, i) => String(i + 1));
  const byDay = t.at(-1)! - t[0]! >= 2 * DAY_MS;
  return t.map((ms) => (byDay ? monthDay(new Date(ms)) : clock(new Date(ms))));
}

/** 聊这条的消息: 引用了这一批推送, 且 (一批不止一条时) 第一行是这条的标题。 */
export const quoteLine = (e: Pick<FeedEntry, "title">) => `${QUOTE}${e.title}`;
export function talkOf(e: FeedEntry, msgs: Message[], single: boolean): Message[] {
  return msgs.filter((m) => m.reply?.seq === e.seq && !m.deleted && (single || textOf(m).startsWith(quoteLine(e))));
}

function Visual({ e }: { e: FeedEntry }) {
  const kind = feedCoverKind(e);
  if (kind === "image") return <img src={e.cover!.url} alt={e.cover!.alt ?? ""} referrerPolicy="no-referrer" className="max-h-full w-full rounded-lg object-contain" />;
  const s = e.series!;
  const st = feedSeriesStats(s);
  const xs = stamps(s);
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="text-xs text-muted-foreground">{[s.label, e.site].filter(Boolean).join(" · ")}</div>
      <div className="text-4xl font-semibold tracking-tight tabular-nums">{feedValueText(s, st.last)}</div>
      <div className="text-sm text-muted-foreground tabular-nums">
        {LOW} {feedValueText(s, st.min)} · {HIGH} {feedValueText(s, st.max)} · 比起点 {feedPct(st.change)}
      </div>
      <div className="mt-4">
        <AreaTrend data={s.values.map((v, i) => ({ t: xs[i], v }))} x="t" series={[{ key: "v", label: s.label ?? "数值" }]} valueFormatter={(v) => feedValueText(s, v)} height={CHART_H} />
      </div>
    </div>
  );
}

function Body({ e }: { e: FeedEntry }) {
  const links = e.links.filter((l) => l.url !== e.url);
  return (
    <div className="flex flex-col gap-3 text-[15px] leading-7">
      {e.summary && <p className="break-words whitespace-pre-wrap text-foreground/90">{e.summary}</p>}
      {e.todo && (
        <p>
          <span className="text-muted-foreground">要做 </span>
          {e.todo}
          {e.until && <span className="text-muted-foreground"> · 截止 {e.until}</span>}
        </p>
      )}
      {!e.todo && e.until && <p className="text-muted-foreground">截止 {e.until}</p>}
      {e.verdict && (
        <p>
          <span className="text-muted-foreground">建议 </span>
          {e.verdict.text}
          {e.verdict.note && <span className="text-muted-foreground">, {e.verdict.note}</span>}
        </p>
      )}
      {e.quote && (
        <p className="text-foreground/90">
          「{e.quote.text}」
          {e.quote.where && <span className="text-sm text-muted-foreground"> {e.quote.where}</span>}
        </p>
      )}
      {e.why && <p className="text-sm text-muted-foreground">{e.why}</p>}
      {e.detail && <StaticNodes nodes={e.detail} onOpen={(t) => feedOpen({ key: e.key, ...t })} />}
      {links.length > 0 && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {links.map((l) => (
            <a key={l.url} href={l.url} {...EXTERNAL} className="text-brand hover:underline">
              {l.label}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

export function Talk({ msgs }: { msgs: Message[] }) {
  if (!msgs.length) return <p className="text-sm text-muted-foreground">还没有人聊这条</p>;
  return (
    <ul className="flex flex-col gap-2">
      {msgs.map((m) => {
        const text = textOf(m).split("\n").filter((l) => !l.startsWith(QUOTE)).join("\n");
        return (
          <li key={m.id} className="text-sm">
            <span className="text-muted-foreground">{m.source.name} · {clock(new Date(m.ts))}</span>
            <p className="break-words whitespace-pre-wrap">{text}</p>
          </li>
        );
      })}
    </ul>
  );
}

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

export function FeedDetail({ channel, meta, list, at, msgs, act, onGo, longRead }: { channel: string; meta: ChatMeta | undefined; list: FeedEntry[]; at: number; msgs: Message[]; act: FeedActions; onGo: (key: string | null) => void; longRead?: (id: string) => FeedEntry | undefined }) {
  const e = list[at]!;
  const prev = list[at - 1];
  const next = list[at + 1];
  const batch = msgs.find((m) => m.seq === e.seq);
  const single = list.filter((x) => x.seq === e.seq).length <= 1;
  const star = feedSignals.get(channel, e.key).state === "fav";
  const noise = feedSignals.get(channel, e.key).label === "noise";
  const visual = feedCoverKind(e) !== "text";
  // 同一件事的长文 (#896, more): 详情里一行 "长文: 标题", 点了进阅读页
  const long = e.more ? longRead?.(e.more) : undefined;
  useEffect(() => act.opened(e.key), [e.key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const on = (ev: KeyboardEvent) => {
      if (ev.altKey || ev.ctrlKey || ev.metaKey || typing(ev.target)) return;
      const to = ev.key === "j" || ev.key === "ArrowDown" ? next : ev.key === "k" || ev.key === "ArrowUp" ? prev : undefined;
      if (!to) return;
      ev.preventDefault();
      onGo(to.key);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [prev, next, onGo]);
  const send = (text: string, mentions: string[]) => {
    chats.send(channel, single ? text : `${quoteLine(e)}\n${text}`, { mentions, ...(batch ? { reply: batch } : {}) });
    return Promise.resolve();
  };
  const title = e.url ? (
    <a href={e.url} {...EXTERNAL} className="hover:underline">
      {e.title}
    </a>
  ) : (
    e.title
  );
  return (
    <KitOverlay open onClose={() => onGo(null)} size="desk" title={title} description={`${e.site || e.source} · ${feedTime(e.time)}`} bodyClass="flex-1 overflow-hidden" testId="feed-detail">
      <div className="flex min-h-0 flex-1 gap-6">
        {visual && <div className="flex w-1/2 min-w-0 shrink-0 items-start overflow-hidden"><Visual e={e} /></div>}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto pr-1">
            <Body e={e} />
            {long && (
              <p className="mt-3 text-[15px]">
                <span className="text-muted-foreground">长文: </span>
                <a href={link("chat", channel, ARTICLE_SEG, long.key)} className="text-brand hover:underline">
                  {long.title}
                </a>
              </p>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" aria-pressed={star} onClick={() => act.toggleState(e.key, "fav")}>
                <Star className={star ? "fill-current" : ""} />
                {star ? "已收藏" : "收藏"}
              </Button>
              {e.url && (
                <Button size="sm" variant="ghost" asChild>
                  <a href={e.url} {...EXTERNAL}>
                    <ExternalLink />
                    打开原文
                  </a>
                </Button>
              )}
              <Button size="sm" variant="ghost" aria-pressed={noise} onClick={() => act.toggleLabel(e.key, "noise")}>
                <ThumbsDown />
                {noise ? "已少推这类" : "少推这类"}
              </Button>
            </div>
            <Separator className="my-4" />
            <div className="mb-2 text-sm font-medium">群里聊这条</div>
            <Talk msgs={talkOf(e, msgs, single)} />
          </div>
          <div className="pt-3">
            <Composer key={e.key} channel={channel} meta={meta} reply={null} onClearReply={() => undefined} placeholder="说点什么, 会带上这条发到群里" intercept={(t, m) => send(t, m)} />
          </div>
        </div>
      </div>
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Button size="icon-sm" variant="ghost" aria-label="上一条" disabled={!prev} onClick={() => prev && onGo(prev.key)}>
          <ChevronUp />
        </Button>
        <Button size="icon-sm" variant="ghost" aria-label="下一条" disabled={!next} onClick={() => next && onGo(next.key)}>
          <ChevronDown />
        </Button>
        <span className="min-w-0 truncate">{next ? `下一条: ${next.title} · 按 J 或 ↓` : "已经是最后一条"}</span>
      </div>
    </KitOverlay>
  );
}
