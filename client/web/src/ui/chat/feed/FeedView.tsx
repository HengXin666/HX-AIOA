import { feedTagsOf } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { CoverCard } from "@hx/ui/ui/cover-card";
import { Masonry } from "@hx/ui/ui/masonry";
import { Tabs, TabsList, TabsTrigger } from "@hx/ui/ui/tabs";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useChats } from "../../../app/hooks";
import { link, useLoc } from "../../../app/router";
import { chats, textOf, titleOf, type Message } from "../../../core/chats";
import { TXT_LOAD_MORE } from "../../../core/constants";
import { feedExpand, feedExpandedKey, feedRead } from "../../../core/feed-expand";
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
import { FeedCard } from "./FeedCard";
import { FeedDetail } from "./FeedDetail";
import { useFeedActions } from "./feed-actions";
import { FEED_MODES, useFeedFilter, type FeedMode } from "./feed-filter";

// 信息流群 (#874, 对照安卓 feed/FeedView.kt): 页头 群名 + 信息流 | 聊天 + 群资料; 一行频道 (推荐 + 本群标签, 右侧 收藏 / 看过); 主体 HX-UI Masonry 封面墙;
// 底部一行群里最新一句 (点了切到聊天) + 常驻输入框 (@ 与 + 接入 Agent)。点卡打开详情 (FeedDetail), 打开哪条记在地址 #/chat/<群>/<条目 id> (切点 ui.feed.expand)
// 墙上的排序是切点 ui.feed.rank, core: 按推送时间新到旧 (feedEntries 已是), 标了噪音的不上墙, 失效的淡显
const COLUMNS = { 0: 2, 840: 3 };
const GAP = 16;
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
  const openCard = (e: FeedEntry) => (e.article ? feedRead(channel, e.key) : go(e.key));
  const briefs = shown.filter((e) => !e.article);
  const at = open ? briefs.findIndex((e) => e.key === open) : -1;
  const go = useCallback((key: string | null) => feedExpand({ channel, key: key ?? "", open: key !== null }), [channel]);
  const talk = lastTalk(thread?.items ?? []);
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
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-4 pb-6">
        {!thread ? (
          <Masonry items={[]} getKey={(_, i) => i} renderItem={() => null} columns={COLUMNS} gap={GAP} loading skeletonCount={6} renderSkeleton={() => <CoverCard.Skeleton />} />
        ) : shown.length === 0 ? (
          <KitQuiet>{view.pick === "fav" ? "还没有收藏, 点开一条按 收藏" : view.pick === "seen" ? "还没有看过的" : "这里还没有内容"}</KitQuiet>
        ) : reading ? (
          <ArticleList channel={channel} list={shown} all={all} msgs={thread.items} act={act} onRead={(e, talk) => (talk ? readAndTalk(channel, e.key) : feedRead(channel, e.key))} />
        ) : (
          <Masonry
            items={shown}
            getKey={(e) => e.key}
            columns={COLUMNS}
            gap={GAP}
            renderItem={(e) => (
              <div onContextMenu={act.open(e)}>
                <FeedCard e={e} onOpen={() => openCard(e)} dim={shownStatus(e.status, sig(e)) === "dead"} />
              </div>
            )}
            onEndReached={endReached}
          />
        )}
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
      {at >= 0 && <FeedDetail channel={channel} meta={meta} list={briefs} at={at} msgs={thread?.items ?? []} act={act} onGo={go} longRead={(id) => all.find((x) => x.key === id && x.article)} />}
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
