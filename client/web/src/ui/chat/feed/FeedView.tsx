import { feedTagsOf } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { CoverCard } from "@hx/ui/ui/cover-card";
import { Tabs, TabsList, TabsTrigger } from "@hx/ui/ui/tabs";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useChats } from "../../../app/hooks";
import { link, useLoc } from "../../../app/router";
import { chats, textOf, titleOf, type Message } from "../../../core/chats";
import { TXT_LOAD_MORE } from "../../../core/constants";
import { feedExpand, feedExpandedKey, feedReadHref } from "../../../core/feed-expand";
import { feedRefill } from "../../../core/feed-refill";
import { clock, feedEntries, isFeedTalk, labelOf, type FeedEntry } from "../../../core/feed-items";
import { feedSignals } from "../../../core/feed-signals";
import { shownStatus } from "../../../core/feed-signals-model";
import { Composer } from "../../Composer";
import { AgentIcon, KitQuiet, kitToast } from "../../kit";
import { PageHeader } from "../../kit/Panes";
import { CONNECT_AGENT } from "../agent-kinds";
import { AgentConnect } from "../connect/AgentConnect";
import { isGroupChat } from "../info/model";
import { useInfoWho } from "../info/who";
import { ArticleList } from "./ArticleList";
import { readAndTalk } from "./ArticleView";
import { FEED_COVER_ASPECT, FeedCard } from "./FeedCard";
import { FeedReader } from "./FeedReader";
import { useFeedActions } from "./feed-actions";
import { FEED_MODES, useFeedFilter, type FeedMode } from "./feed-filter";

// 信息流群 (#874 #853, 对照安卓 feed/FeedView.kt): 页头 群名 + 信息流 | 聊天 + 群资料; 一行频道 (推荐 + 本群标签, 右侧 收藏 / 看过);
// 主体是对齐的封面网格 (#853 主人: "消息乱七八糟的, 能不能对齐一下"): 每张卡同一比例封面, 两行标题, 一行来源 · 时间 · 一个数字, 行与行对齐, 往下刷到底自动续;
// 底部一行群里最新一句 (点了切到聊天) + 常驻输入框 (@ 与 + 接入 Agent)。点卡从左侧滑出阅读层 (FeedReader, 右滑收回, 左滑下一篇), 打开哪条记在地址 #/chat/<群>/<条目 id> (切点 ui.feed.expand)
// 墙上的排序是切点 ui.feed.rank, core: 按推送时间新到旧 (feedEntries 已是), 标了噪音的不上墙, 失效的淡显
const SKELETONS = 8;
// 刷到底: 离底部还有这么多像素就续下一页
const END_MARGIN = "600px";
const RECOMMEND = "推荐";
// 文章 频道 (#896): 频道行最后一个, 单列文章流只收文章; 值不会和标签 id (小写英文) 撞
const ARTICLES = "文章";

const useSignals = () => useSyncExternalStore((fn) => feedSignals.changed.on(fn), () => feedSignals.version);
/** 群里最新一句人话 (不算推送本身)。 */
const lastTalk = (items: Message[]): Message | undefined => [...items].reverse().find((m) => !m.deleted && isFeedTalk(m) && textOf(m).trim());

export default function FeedView({ channel, narrow, onPane }: { channel: string; narrow: boolean; onPane?: () => void }) {
  useChats();
  useSignals();
  const act = useFeedActions(channel);
  const meta = chats.meta(channel);
  const thread = chats.thread(channel);
  const tags = feedTagsOf(meta).tags;
  const view = useFeedFilter();
  const open = feedExpandedKey(useLoc());
  const who = useInfoWho(channel);
  const [connect, setConnect] = useState(false);

  useEffect(() => {
    void chats.loadThread(channel).catch((e: Error) => kitToast.error(e.message));
  }, [channel]);
  const top = thread?.items[thread.items.length - 1]?.seq ?? 0;
  useEffect(() => {
    if (meta) chats.markRead(channel);
  }, [channel, top, meta]);

  const all = useMemo(() => feedEntries(thread?.items ?? []), [thread?.items]);
  const keys = all.map((e) => e.key).join("\n");
  useEffect(() => {
    const load = (): void =>
      void feedSignals
        .load(channel)
        .then(() => feedSignals.migrate(channel, keys ? keys.split("\n") : []))
        .catch((e: Error) => kitToast.error(`标记没取到: ${e.message}`, { retry: load }));
    load();
  }, [channel, keys]);

  const sig = (e: FeedEntry) => feedSignals.get(channel, e.key);
  const kinds = [...new Set(all.map((e) => e.kind))].sort((a, b) => idx(tags, a) - idx(tags, b));
  const shown = all.filter((e) => {
    const f = sig(e);
    if (view.pick === "fav") return f.state === "fav";
    if (view.pick === "seen") return Boolean(f.openedAt);
    if (view.channel === ARTICLES) return Boolean(e.article) && f.label !== "noise";
    return f.label !== "noise" && !act.leaving(e.key) && (view.channel === null || e.kind === view.channel);
  });
  const reading = view.channel === ARTICLES && !view.pick;
  // 刷到底 (#896): 更早的先续上; 没有更早的了, 推荐与标签频道叫推送 Agent 补一批 (每群 15 分钟一次), 文章频道不催
  const endReached = !thread?.synced ? undefined : thread.more ? () => void chats.loadThread(channel) : reading || view.pick ? undefined : () => feedRefill(channel);
  const briefs = shown.filter((e) => !e.article);
  const at = open ? briefs.findIndex((e) => e.key === open) : -1;
  const go = useCallback((key: string | null) => feedExpand({ channel, key: key ?? "", open: key !== null }), [channel]);
  const talk = lastTalk(thread?.items ?? []);
  const end = useEndReached(endReached);
  const canConnect = Boolean(who && isGroupChat(who));
  const toChat = () => view.set({ mode: "chat" });
  const pickBtn = (p: "fav" | "seen", label: string) => (
    <Button size="sm" variant={view.pick === p ? "secondary" : "ghost"} aria-pressed={view.pick === p} className={view.pick === p ? "" : "text-muted-foreground"} onClick={() => view.set({ pick: view.pick === p ? null : p, channel: null })}>
      {label}
    </Button>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            <span className="truncate">{meta ? titleOf(meta) : channel}</span>
            <Tabs value="feed" onValueChange={(m) => view.set({ mode: m as FeedMode })}>
              <TabsList>
                {FEED_MODES.map(([m, label]) => (
                  <TabsTrigger key={m} value={m}>
                    {label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          </span>
        }
        back={narrow ? link("chat") : undefined}
        actions={onPane && <Button size="sm" variant="ghost" onClick={onPane}>群资料</Button>}
      />
      <div className="flex items-center border-b border-border px-3">
        <Tabs value={view.pick ? "" : (view.channel ?? RECOMMEND)} onValueChange={(v) => view.set({ channel: v === RECOMMEND ? null : v, pick: null })}>
          <TabsList variant="line">
            <TabsTrigger value={RECOMMEND}>{RECOMMEND}</TabsTrigger>
            {kinds.map((k) => (
              <TabsTrigger key={k} value={k}>
                {labelOf(tags, k)}
              </TabsTrigger>
            ))}
            <TabsTrigger value={ARTICLES}>{ARTICLES}</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="ml-auto flex gap-1">
          {pickBtn("fav", "收藏")}
          {pickBtn("seen", "看过")}
        </div>
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-4 pb-6">
          {!thread ? (
            <div className={GRID} aria-busy>
              {Array.from({ length: SKELETONS }, (_, i) => (
                <CoverCard.Skeleton key={i} aspect={FEED_COVER_ASPECT} />
              ))}
            </div>
          ) : shown.length === 0 ? (
            <KitQuiet>{view.pick === "fav" ? "还没有收藏, 点开一条按 收藏" : view.pick === "seen" ? "还没有看过的" : "这里还没有内容"}</KitQuiet>
          ) : reading ? (
            <ArticleList channel={channel} list={shown} all={all} msgs={thread.items} act={act} onTalk={(e) => readAndTalk(channel, e.key)} />
          ) : (
            <div className={GRID}>
              {shown.map((e) => (
                <div key={e.key} onContextMenu={act.open(e)} className={open === e.key ? "rounded-xl ring-2 ring-primary/40" : undefined}>
                  <FeedCard e={e} href={e.article ? feedReadHref(channel, e.key) : undefined} onOpen={e.article ? undefined : () => go(e.key)} dim={shownStatus(e.status, sig(e)) === "dead"} />
                </div>
              ))}
            </div>
          )}
          {!reading && <div ref={end} aria-hidden className="h-px" />}
          {thread?.more && thread.synced && (
            <div className="p-3 text-center">
              <Button size="sm" variant="ghost" onClick={() => void chats.loadThread(channel)}>
                {TXT_LOAD_MORE}
              </Button>
            </div>
          )}
        </div>
        {talk && (
          <div className="border-t border-border px-3 pt-1">
            <Button size="xs" variant="ghost" className="max-w-full justify-start font-normal text-muted-foreground" title="去聊天" onClick={toChat}>
              <span className="truncate">
                {talk.source.name} {clock(new Date(talk.ts))}: {textOf(talk).split("\n").filter((l) => !l.startsWith("> ")).join(" ")}
              </span>
            </Button>
          </div>
        )}
        <Composer
          key={channel}
          channel={channel}
          meta={meta}
          reply={null}
          onClearReply={() => undefined}
          extras={canConnect ? [{ id: "agent", label: CONNECT_AGENT, icon: <AgentIcon />, run: () => setConnect(true) }] : []}
        />
        {at >= 0 && <FeedReader channel={channel} meta={meta} list={briefs} at={at} msgs={thread?.items ?? []} act={act} onGo={go} longRead={(id) => all.find((x) => x.key === id && x.article)} />}
      </div>
      {connect && who && <AgentConnect channel={channel} onClose={() => setConnect(false)} canPoll={who.accountOwner} />}
      {act.node}
    </div>
  );
}

/** 频道顺序跟本群标签表, 表外的排最后。 */
function idx(tags: { id: string }[], k: string): number {
  const i = tags.findIndex((t) => t.id === k);
  return i < 0 ? tags.length : i;
}

// 对齐的网格: 卡宽 240 起自动排列, 最宽 1280 居中
const GRID = "mx-auto grid max-w-[1280px] grid-cols-[repeat(auto-fill,minmax(240px,1fr))] items-start gap-x-4 gap-y-6";

/** 刷到底 (切点 ui.feed.rank 之后): 底部哨兵进视口就续, 每次进视口只叫一次。 */
function useEndReached(cb: (() => void) | undefined) {
  const fn = useRef(cb);
  fn.current = cb;
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!el) return;
    const io = new IntersectionObserver((es) => es.some((x) => x.isIntersecting) && fn.current?.(), { rootMargin: END_MARGIN });
    io.observe(el);
    return () => io.disconnect();
  }, [el]);
  return setEl;
}
