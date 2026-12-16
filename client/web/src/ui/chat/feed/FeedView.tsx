import { Tabs, TabsList, TabsTrigger } from "@hx/ui/ui/tabs";
import { FEED_CHIP_ASIDE, FEED_CHIP_INTERRUPTS, feedGroupPeek, feedHome, feedHomeIsNew, feedShape, feedTagsOf } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Check } from "lucide-react";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { kitToast } from "../../kit/feedback";
import { useChats } from "../../../app/hooks";
import { nav, useLoc } from "../../../app/router";
import { feedExpand, feedExpandedKey } from "../../../core/feed-expand";
import { chats, titleOf } from "../../../core/chats";
import { TXT_LOAD_MORE } from "../../../core/constants";
import { feedEntries, feedHeads, labelOf, type FeedEntry } from "../../../core/feed-items";
import { feedSeenTake } from "../../../core/feed-seen";
import { feedSignals } from "../../../core/feed-signals";
import { feedInTab, shownStatus } from "../../../core/feed-signals-model";
import { PageHeader } from "../../kit/Panes";
import { KitLoading, KitChips } from "../../kit";
import { FeedCard } from "./FeedCard";
import { feedAnchor, FeedAside, FeedGroupHead, FeedGroupRest, FeedHomeBar, FeedMovedRow } from "./FeedHome";
import { useFeedActions } from "./feed-actions";
import { useFeedFilter, type FeedTab } from "./feed-filter";

const alertFirst = (e: Parameters<typeof feedShape>[0]): number => (feedShape(e) === "interrupt" ? 1 : 0);

const TABS: [FeedTab, string][] = [
  ["today", "今天"],
  ["all", "全部"],
  ["fav", "收藏"],
  ["used", "用过"],
  ["noise", "噪音"],
];
const EMPTY: Partial<Record<FeedTab, string>> = { fav: "还没有收藏, 点条目右上角的星标或右键收藏", noise: "没有标为噪音的条目" };
const LIVE = new Set(["ok", "go"]);
// 今天 / 全部按主人的事分组 (#732 首屏, 切点 ui.feed.home); 收藏 / 用过 / 噪音照旧平铺
const GROUPED = new Set<FeedTab>(["today", "all"]);

const startOfDay = () => new Date(new Date().setHours(0, 0, 0, 0)).getTime();
const useSignals = () => useSyncExternalStore((fn) => feedSignals.changed.on(fn), () => feedSignals.version);

// 信息流群 (对照安卓 feed/FeedView.kt): 今天 / 全部 / 收藏 / 用过 / 噪音, 类别筛选, 只看有效 (筛选记在查询串, feed-filter.ts)
// 今天 / 全部是首屏编排 (#732): 顶上 "上次打开之后新增 N 条" + 概览 (各格只算新到的, 点了跳过去), 新到的卡标 "新"; 打断卡置顶占满一行;
// 强关联按事分组, 组头可折叠, 每组露前 FEED_GROUP_PEEK 张, 其余收成标题行 + "还有 N 条"; 刚标关联错了的原位留一行可撤销; 其余进关系不大的 (默认收起); 一条强关联都没有时平铺
// 网格 items-start: 一张卡展开依据只拉高自己, 不把同一行别的卡拉成空卡
// 标记是本人存服务端的反馈信号 (#678, core/feed-signals.ts), 打开群时取, 本机旧标记顺手搬上去
// 展开哪一条记在地址里 (切点 ui.feed.expand, #666): #/chat/<群>/<条目 key>, 刷新, 前进后退, 发链接都能回到展开状态
export default function FeedView({ channel, narrow, onPane }: { channel: string; narrow: boolean; onPane?: () => void }) {
  useChats();
  useSignals();
  const act = useFeedActions(channel);
  const meta = chats.meta(channel);
  const thread = chats.thread(channel);
  const tags = feedTagsOf(meta).tags;
  const { tab, kind, live, aside, gopen, gfold, set } = useFeedFilter();
  const since = useMemo(() => feedSeenTake(channel), [channel]);
  const open = feedExpandedKey(useLoc());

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
  const today = startOfDay();
  const inTab = all.filter((e) => feedInTab(tab, e.ts >= today, sig(e), act.leaving(e.key)));
  const kinds = [...tags.map((t) => t.id), ...[...new Set(all.map((e) => e.kind))].filter((k) => !tags.some((t) => t.id === k))];
  // 打断卡 (#710, attention: interrupt) 排在最前, 其余保持原顺序 (sort 是稳定的)
  const shown = inTab.filter((e) => (kind === null || e.kind === kind) && (!live || LIVE.has(shownStatus(e.status, sig(e)) ?? ""))).sort((a, b) => alertFirst(b) - alertFirst(a));
  const heads = useMemo(() => feedHeads(thread?.items ?? []), [thread?.items]);
  const home = GROUPED.has(tab) ? feedHome(shown, { since, heads, relWrong: (k) => feedSignals.get(channel, k).rel === "wrong", moved: act.moved }) : null;
  const card = (e: FeedEntry, slot: { grouped?: boolean; wide?: boolean } = {}) => (
    <FeedCard key={e.key} e={e} group={channel} tags={tags} open={open === e.key} onOpen={(v) => feedExpand({ channel, key: e.key, open: v })} act={act} fresh={home ? feedHomeIsNew(home.since, e.ts) : false} {...slot} />
  );
  const fold = (id: string, v: boolean) => set({ gfold: v ? [...gfold, id] : gfold.filter((x) => x !== id) });
  const jump = (id: string): void => {
    if (id === FEED_CHIP_INTERRUPTS) return void document.querySelector("[data-shape=interrupt]")?.scrollIntoView({ block: "start", behavior: "smooth" });
    if (gfold.includes(id)) fold(id, false);
    if (id === FEED_CHIP_ASIDE && !aside) set({ aside: true });
    requestAnimationFrame(() => document.getElementById(feedAnchor(id))?.scrollIntoView({ block: "start", behavior: "smooth" }));
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader title={meta ? titleOf(meta) : channel} sub="信息流" back={narrow ? () => nav("chat") : undefined} actions={onPane && <Button size="sm" variant="ghost" onClick={onPane}>群资料</Button>} />
      <Tabs value={tab} onValueChange={(v) => set({ tab: v as FeedTab })} className="px-3 pt-2">
        <TabsList variant="line">
          {TABS.map(([t, label]) => (
            <TabsTrigger key={t} value={t}>
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <div className="flex gap-1 overflow-x-auto px-3 py-2">
        <KitChips label="类别" all allCount={inTab.length} value={kind} onChange={(k) => set({ kind: k })} options={kinds.flatMap((k) => { const n = inTab.filter((e) => e.kind === k).length; return n > 0 ? [{ value: k, label: labelOf(tags, k), count: n }] : []; })} />
        {all.some((e) => e.status) && (
          <Button size="xs" variant={live ? "secondary" : "ghost"} onClick={() => set({ live: !live })}>
            <Check />
            只看有效
          </Button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-6">
        <div className="grid max-w-5xl items-start gap-3 [grid-template-columns:repeat(auto-fill,minmax(320px,1fr))]">
          {home && shown.length > 0 && <FeedHomeBar home={home} onJump={jump} />}
          {!thread && <KitLoading />}
          {thread && shown.length === 0 && <p className="col-span-full p-10 text-center text-sm text-muted-foreground">{EMPTY[tab] ?? "这里还没有内容"}</p>}
          {home?.groups.length ? (
            <>
              {home.interrupts.map((e) => card(e, { wide: true }))}
              {home.groups.map((g) => {
                const folded = gfold.includes(g.id);
                const p = feedGroupPeek(g, gopen.includes(g.id));
                return [
                  <FeedGroupHead key={`g:${g.id}`} g={g} folded={folded} onFold={(v) => fold(g.id, v)} />,
                  ...(folded
                    ? []
                    : [
                        ...p.shown.map((s) => (s.moved ? <FeedMovedRow key={`m:${s.it.key}`} e={s.it} onUndo={() => act.toggleRel(s.it.key)} /> : card(s.it, { grouped: true }))),
                        <FeedGroupRest key={`r:${g.id}`} items={p.rest} since={home.since} onOpen={() => set({ gopen: [...gopen, g.id] })} />,
                      ]),
                ];
              })}
              <FeedAside items={home.aside} since={home.since} open={aside} onOpen={(v) => set({ aside: v })} card={(e) => card(e)} />
            </>
          ) : (
            shown.map((e) => card(e, { wide: feedShape(e) === "interrupt" }))
          )}
        </div>
        {thread?.more && thread.synced && (
          <div className="p-3 text-center">
            <Button size="sm" variant="ghost" onClick={() => void chats.loadThread(channel)}>
              {TXT_LOAD_MORE}
            </Button>
          </div>
        )}
      </div>
      {act.node}
    </div>
  );
}
