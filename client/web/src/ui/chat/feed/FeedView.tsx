import { Tabs, TabsList, TabsTrigger } from "@hx/ui/ui/tabs";
import { FEED_CHIP_ASIDE, FEED_CHIP_INTERRUPTS, feedGroupPeek, feedHome, feedHomeIsNew, feedShape, feedTagsOf } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { ArrowLeft, Check } from "lucide-react";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { kitToast } from "../../kit/feedback";
import { useChats } from "../../../app/hooks";
import { useLoc } from "../../../app/router";
import { feedExpand, feedExpandedKey } from "../../../core/feed-expand";
import { chats } from "../../../core/chats";
import { TXT_LOAD_MORE } from "../../../core/constants";
import { feedEntries, feedHeads, labelOf, type FeedEntry } from "../../../core/feed-items";
import { feedSeenTake } from "../../../core/feed-seen";
import { feedSignals } from "../../../core/feed-signals";
import { feedInTab, shownStatus } from "../../../core/feed-signals-model";
import { KitLoading, KitChips } from "../../kit";
import { FeedCard } from "./FeedCard";
import { feedAnchor, FeedAside, FeedGroupHead, FeedHomeBar, FeedMovedRow } from "./FeedHome";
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

// 信息流群的看板 (对照安卓 feed/FeedView.kt): 页头, 输入框, 右栏由会话页给 (#851, 看板只是群的一个视图); 今天 / 全部 / 收藏 / 用过 / 噪音, 类别筛选, 只看有效 (筛选记在查询串, feed-filter.ts)
// 今天 / 全部是首屏编排 (#732): 顶上 "上次打开之后新增 N 条" + 概览 (各格只算新到的, 点了跳过去), 新到的卡标 "新"; 打断卡置顶占满一行;
// 强关联按事分组, 组头可折叠 (唯一一层折叠), 组里的卡全部露出, 卡片外面平铺全文与依据 (#851 一层看全); 组里只有一张的卡占满一行; 刚标关联错了的原位留一行可撤销; 其余进关系不大的 (默认展开); 一条强关联都没有时平铺
// 网格按看板自己的宽度排 (auto-fill, 最窄 320): 右栏打开挤窄时自动变单列, 不横向滚动; items-start 一张卡高只拉高自己
// 有走势大图或详情节点的卡整卡点进详情页 (同一视图里换成这一条, 顶上 "← 信息流" 回来)
// 标记是本人存服务端的反馈信号 (#678, core/feed-signals.ts), 打开群时取, 本机旧标记顺手搬上去
// 展开哪一条记在地址里 (切点 ui.feed.expand, #666): #/chat/<群>/<条目 key>, 刷新, 前进后退, 发链接都能回到展开状态
export default function FeedView({ channel }: { channel: string }) {
  useChats();
  useSignals();
  const act = useFeedActions(channel);
  const meta = chats.meta(channel);
  const thread = chats.thread(channel);
  const tags = feedTagsOf(meta).tags;
  const { tab, kind, live, aside, gfold, set } = useFeedFilter();
  const since = useMemo(() => feedSeenTake(channel), [channel]);
  const open = feedExpandedKey(useLoc());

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
    <FeedCard key={e.key} e={e} group={channel} tags={tags} onOpen={(v) => feedExpand({ channel, key: e.key, open: v })} act={act} fresh={home ? feedHomeIsNew(home.since, e.ts) : false} {...slot} />
  );
  const detail = open ? all.find((e) => e.key === open) : undefined;
  const fold = (id: string, v: boolean) => set({ gfold: v ? [...gfold, id] : gfold.filter((x) => x !== id) });
  const jump = (id: string): void => {
    if (id === FEED_CHIP_INTERRUPTS) return void document.querySelector("[data-shape=interrupt]")?.scrollIntoView({ block: "start", behavior: "smooth" });
    if (gfold.includes(id)) fold(id, false);
    if (id === FEED_CHIP_ASIDE && !aside) set({ aside: true });
    requestAnimationFrame(() => document.getElementById(feedAnchor(id))?.scrollIntoView({ block: "start", behavior: "smooth" }));
  };

  if (detail)
    return (
      <div className="flex min-h-0 flex-1 flex-col" data-feed-board="" data-feed-page={detail.key}>
        <div className="flex items-center gap-2 border-b border-border bg-background px-3 py-1.5">
          <Button size="sm" variant="ghost" onClick={() => feedExpand({ channel, key: detail.key, open: false })}>
            <ArrowLeft />
            信息流
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
          <div className="mx-auto grid max-w-3xl">
            <FeedCard e={detail} group={channel} tags={tags} page onOpen={(v) => feedExpand({ channel, key: detail.key, open: v })} act={act} />
          </div>
        </div>
        {act.node}
      </div>
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-feed-board="">
      <Tabs value={tab} onValueChange={(v) => set({ tab: v as FeedTab })} className="px-3 pt-2">
        <TabsList variant="line">
          {TABS.map(([t, label]) => (
            <TabsTrigger key={t} value={t}>
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      {/* 筛选条与卡片区之间有分隔线, 卡片只在下面的滚动区里走, 不钻到筛选条下面 */}
      <div className="flex gap-1 overflow-x-auto border-b border-border bg-background px-3 py-2">
        <KitChips label="类别" all allCount={inTab.length} value={kind} onChange={(k) => set({ kind: k })} options={kinds.flatMap((k) => { const n = inTab.filter((e) => e.kind === k).length; return n > 0 ? [{ value: k, label: labelOf(tags, k), count: n }] : []; })} />
        {all.some((e) => e.status) && (
          <Button size="xs" variant={live ? "secondary" : "ghost"} onClick={() => set({ live: !live })}>
            <Check />
            只看有效
          </Button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-3 pt-3 pb-6">
        <div className="grid max-w-5xl items-start gap-3 [grid-template-columns:repeat(auto-fill,minmax(min(100%,320px),1fr))]">
          {home && shown.length > 0 && <FeedHomeBar home={home} onJump={jump} />}
          {!thread && <KitLoading />}
          {thread && shown.length === 0 && <p className="col-span-full p-10 text-center text-sm text-muted-foreground">{EMPTY[tab] ?? "这里还没有内容"}</p>}
          {home?.groups.length ? (
            <>
              {home.interrupts.map((e) => card(e, { wide: true }))}
              {home.groups.map((g) => {
                const folded = gfold.includes(g.id);
                // 一层看全 (#851): 组里的卡全部露出, 不再收成 "还有 N 条"
                const p = feedGroupPeek(g, true);
                return [
                  <FeedGroupHead key={`g:${g.id}`} g={g} folded={folded} onFold={(v) => fold(g.id, v)} />,
                  ...(folded ? [] : p.shown.map((s) => (s.moved ? <FeedMovedRow key={`m:${s.it.key}`} e={s.it} onUndo={() => act.toggleRel(s.it.key)} /> : card(s.it, { grouped: true, wide: p.shown.length === 1 })))),
                ];
              })}
              <FeedAside items={home.aside} since={home.since} open={aside} onOpen={(v) => set({ aside: v })} card={(e) => card(e, { wide: home.aside.length === 1 })} />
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
