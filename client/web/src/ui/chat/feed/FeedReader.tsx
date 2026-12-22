import type { ChatMeta } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Separator } from "@hx/ui/ui/separator";
import { ChevronLeft, ChevronRight, ExternalLink, Star, ThumbsDown } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent, type WheelEvent } from "react";
import { link } from "../../../app/router";
import { chats, type Message } from "../../../core/chats";
import { EXTERNAL } from "../../../core/constants";
import { ARTICLE_SEG } from "../../../core/feed-expand";
import { feedTime, type FeedEntry } from "../../../core/feed-items";
import { feedSignals } from "../../../core/feed-signals";
import { feedSwipe, feedSwipeFollow, feedWheel, WHEEL_IDLE_MS, type FeedSwipe } from "../../../core/feed-swipe";
import { Composer } from "../../Composer";
import { feedCoverKind } from "./FeedCard";
import { Body, quoteLine, Talk, talkOf, Visual } from "./FeedDetail";
import type { FeedActions } from "./feed-actions";

// 阅读层 (#853, 切点 ui.feed.detail 的 core:, 手势是 ui.feed.swipe): 点墙上一张卡, 阅读层从左侧滑出盖住信息流 (不是弹窗, 页内一层, 地址仍是 #/chat/<群>/<条目 id>);
// 往右滑 (触屏跟手, 触控板双指横滑, ← 或 Esc) 缩回去; 往左滑 (→ 或 J) 下一篇从右边进来, K 回上一篇; 上下滚照常读。
// 一列排: 来源 · 时间, 大标题, 视觉主体 (走势默认近半年, 可切 近 30 天 / 全部), 正文, 收藏 / 原文 / 少推这类, 群里聊这条; 底部常驻带引用的输入框
const OUT_MS = 220;
const ENTER: Record<"open" | "next" | "prev", string> = { open: "slide-in-from-left", next: "slide-in-from-right", prev: "slide-in-from-left" };

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

type Drag = { id: number; x: number; y: number; t: number; dx: number; dy: number; lock?: "x" | "y" };

export function FeedReader({ channel, meta, list, at, msgs, act, onGo, longRead }: { channel: string; meta: ChatMeta | undefined; list: FeedEntry[]; at: number; msgs: Message[]; act: FeedActions; onGo: (key: string | null) => void; longRead?: (id: string) => FeedEntry | undefined }) {
  const e = list[at]!;
  const prev = list[at - 1];
  const next = list[at + 1];
  const root = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const wheel = useRef({ acc: 0, t: 0 });
  const [dx, setDx] = useState(0);
  const [out, setOut] = useState<"left" | "right" | null>(null);
  const [enter, setEnter] = useState<keyof typeof ENTER>("open");
  const batch = msgs.find((m) => m.seq === e.seq);
  const single = list.filter((x) => x.seq === e.seq).length <= 1;
  const sig = feedSignals.get(channel, e.key);
  const star = sig.state === "fav";
  const noise = sig.label === "noise";
  const long = e.more ? longRead?.(e.more) : undefined;

  useEffect(() => act.opened(e.key), [e.key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
    root.current?.focus({ preventScroll: true });
  }, [e.key]);

  // 收回往右滑出, 下一篇当前这篇往左滑出; 减弱动效时直接换
  const run = (go: FeedSwipe | "prev") => {
    if (go === "stay") return setDx(0);
    if (go === "prev" && !prev) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const done = () => {
      setOut(null);
      setDx(0);
      if (go === "close") return onGo(null);
      setEnter(go);
      onGo(go === "next" ? next!.key : prev!.key);
    };
    if (reduce || go === "prev") return done();
    setOut(go === "close" ? "right" : "left");
    setTimeout(done, OUT_MS);
  };

  useEffect(() => {
    const on = (ev: KeyboardEvent) => {
      if (ev.altKey || ev.ctrlKey || ev.metaKey || typing(ev.target)) return;
      const go = ev.key === "Escape" || ev.key === "ArrowLeft" ? "close" : ev.key === "ArrowRight" || ev.key === "j" ? (next ? "next" : null) : ev.key === "k" ? (prev ? "prev" : null) : null;
      if (!go) return;
      ev.preventDefault();
      run(go);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  });

  // 触屏与触控笔跟手; 鼠标不拖 (要选字), 用触控板, 键盘或两边的按钮
  const down = (ev: PointerEvent) => {
    if (ev.pointerType === "mouse" || out) return;
    drag.current = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, t: ev.timeStamp, dx: 0, dy: 0 };
  };
  const move = (ev: PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== ev.pointerId) return;
    d.dx = ev.clientX - d.x;
    d.dy = ev.clientY - d.y;
    if (!d.lock && Math.hypot(d.dx, d.dy) > 8) d.lock = Math.abs(d.dx) > Math.abs(d.dy) ? "x" : "y";
    if (d.lock === "x") setDx(feedSwipeFollow(d.dx, Boolean(next)));
  };
  const up = (ev: PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.id !== ev.pointerId || d.lock !== "x") return setDx(0);
    run(feedSwipe(d.dx, d.dy, ev.timeStamp - d.t, root.current?.clientWidth ?? window.innerWidth, Boolean(next)));
  };
  const onWheel = (ev: WheelEvent) => {
    if (out || Math.abs(ev.deltaX) <= Math.abs(ev.deltaY)) return;
    const w = wheel.current;
    const acc = ev.timeStamp - w.t > WHEEL_IDLE_MS ? 0 : w.acc;
    const r = feedWheel(acc, ev.deltaX, Boolean(next));
    wheel.current = { acc: r.go === "stay" ? r.acc : 0, t: r.go === "stay" ? ev.timeStamp : Number.POSITIVE_INFINITY };
    if (r.go !== "stay") run(r.go);
  };

  const send = (text: string, mentions: string[]) => {
    chats.send(channel, single ? text : `${quoteLine(e)}\n${text}`, { mentions, ...(batch ? { reply: batch } : {}) });
    return Promise.resolve();
  };
  const shift = out === "right" ? "translateX(100%)" : out === "left" ? "translateX(-100%)" : dx ? `translateX(${dx}px)` : undefined;
  const moving = Boolean(out) || dx === 0;

  return (
    <div
      ref={root}
      tabIndex={-1}
      data-testid="feed-reader"
      aria-label={`阅读: ${e.title}`}
      className="absolute inset-0 z-20 flex flex-col overflow-hidden bg-background shadow-xl outline-none [overscroll-behavior-x:contain] [touch-action:pan-y]"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onWheel={onWheel}
    >
      <div key={e.key} className={`flex min-h-0 flex-1 flex-col animate-in fade-in-0 ${ENTER[enter]} duration-300 motion-reduce:animate-none ${moving ? "transition-transform duration-200 ease-out motion-reduce:transition-none" : ""}`} style={shift ? { transform: shift, opacity: out ? 0 : 1 } : undefined}>
        <div className="flex items-center gap-1 border-b border-border px-2 py-1.5 text-xs text-muted-foreground">
          <Button size="sm" variant="ghost" aria-label="收回 (右滑或 Esc)" title="收回 · 右滑或 Esc" onClick={() => run("close")}>
            <ChevronLeft />
            信息流
          </Button>
          <span className="tabular-nums">
            {at + 1} / {list.length}
          </span>
          <span className="ml-auto hidden min-w-0 truncate sm:inline">{next ? `下一篇: ${next.title}` : "已经是最后一篇"}</span>
          <Button size="sm" variant="ghost" aria-label="下一篇 (左滑或 →)" title="下一篇 · 左滑或 →" disabled={!next} onClick={() => run("next")}>
            下一篇
            <ChevronRight />
          </Button>
        </div>
        <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
          <article className="mx-auto flex max-w-[720px] flex-col gap-5 px-6 pt-6 pb-10">
            <header className="flex flex-col gap-2">
              <div className="text-xs text-muted-foreground">
                {e.site || e.source} · {feedTime(e.time)}
              </div>
              <h1 className="text-2xl leading-snug font-semibold tracking-tight break-words">
                {e.url ? (
                  <a href={e.url} {...EXTERNAL} className="hover:underline">
                    {e.title}
                  </a>
                ) : (
                  e.title
                )}
              </h1>
            </header>
            {feedCoverKind(e) !== "text" && <Visual e={e} />}
            <Body e={e} />
            {long && (
              <p className="text-[15px]">
                <span className="text-muted-foreground">长文: </span>
                <a href={link("chat", channel, ARTICLE_SEG, long.key)} className="text-brand hover:underline">
                  {long.title}
                </a>
              </p>
            )}
            <div className="flex flex-wrap gap-2">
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
            <Separator />
            <section className="flex flex-col gap-2">
              <div className="text-sm font-medium">群里聊这条</div>
              <Talk msgs={talkOf(e, msgs, single)} />
            </section>
          </article>
        </div>
        <div className="mx-auto w-full max-w-[760px] px-4 pb-2">
          <Composer key={e.key} channel={channel} meta={meta} reply={null} onClearReply={() => undefined} placeholder="说点什么, 会带上这条发到群里" intercept={(t, m) => send(t, m)} />
        </div>
      </div>
    </div>
  );
}
