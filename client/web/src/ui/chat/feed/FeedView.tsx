import { Tabs, TabsList, TabsTrigger } from "@hx/ui/ui/tabs";
import { Card } from "@hx/ui/ui/card";
import { feedShape, feedTagsOf, type FeedTag } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Check } from "lucide-react";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { kitToast } from "../../kit/feedback";
import { useChats } from "../../../app/hooks";
import { nav, useLoc } from "../../../app/router";
import { feedExpand, feedExpandedKey } from "../../../core/feed-expand";
import { chats, titleOf } from "../../../core/chats";
import { LOCALE, TXT_LOAD_MORE } from "../../../core/constants";
import { feedEntries, labelOf, TAG_OTHER, type FeedEntry } from "../../../core/feed-items";
import { feedSignals } from "../../../core/feed-signals";
import { feedInTab, shownStatus } from "../../../core/feed-signals-model";
import { PageHeader } from "../../kit/Panes";
import { KitLoading, KitChips } from "../../kit";
import { FeedCard } from "./FeedCard";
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
const MAX_STATS = 4;

const startOfDay = () => new Date(new Date().setHours(0, 0, 0, 0)).getTime();
const useSignals = () => useSyncExternalStore((fn) => feedSignals.changed.on(fn), () => feedSignals.version);

// 信息流群 (对照安卓 feed/FeedView.kt): 群里所有推送按条目平铺; 今天 / 全部 / 收藏 / 用过 / 噪音, 类别筛选, 只看有效 (筛选记在查询串, feed-filter.ts)
// 标记是本人存服务端的反馈信号 (#678, core/feed-signals.ts), 打开群时取, 本机旧标记顺手搬上去
// 展开哪一条记在地址里 (切点 ui.feed.expand, #666): #/chat/<群>/<条目 key>, 刷新, 前进后退, 发链接都能回到展开状态
export default function FeedView({ channel, narrow, onPane }: { channel: string; narrow: boolean; onPane?: () => void }) {
  useChats();
  useSignals();
  const act = useFeedActions(channel);
  const meta = chats.meta(channel);
  const thread = chats.thread(channel);
  const tags = feedTagsOf(meta).tags;
  const { tab, kind, live, set } = useFeedFilter();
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
        <div className="mx-auto grid max-w-5xl gap-3 [grid-template-columns:repeat(auto-fill,minmax(320px,1fr))]">
          {tab === "today" && inTab.length > 0 && <Today items={inTab} kinds={kinds} tags={tags} live={(e) => LIVE.has(shownStatus(e.status, sig(e)) ?? "")} />}
          {!thread && <KitLoading />}
          {thread && shown.length === 0 && <p className="col-span-full p-10 text-center text-sm text-muted-foreground">{EMPTY[tab] ?? "这里还没有内容"}</p>}
          {shown.map((e) => (
            <FeedCard key={e.key} e={e} group={channel} tags={tags} open={open === e.key} onOpen={(v) => feedExpand({ channel, key: e.key, open: v })} act={act} />
          ))}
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

function Today({ items, kinds, tags, live }: { items: FeedEntry[]; kinds: string[]; tags: FeedTag[]; live: (e: FeedEntry) => boolean }) {
  const stats = kinds.map((k) => [k, items.filter((e) => e.kind === k).length] as const).filter(([, n]) => n > 0).slice(0, MAX_STATS);
  const rated = items.filter((e) => e.status);
  const ok = rated.filter(live).length;
  return (
    <Card className="col-span-full p-3 gap-0">
      <h3 className="flex text-sm font-semibold text-foreground">
        <span className="flex-1">今天 · {new Date().toLocaleDateString(LOCALE, { month: "numeric", day: "numeric" })}</span>
        <span className="text-xs font-normal text-muted-foreground">截至 {new Date().toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" })}</span>
      </h3>
      {stats.every(([k]) => k === TAG_OTHER) ? (
        <p className="mt-2 text-xs text-muted-foreground">今天 {items.length} 条都是普通消息, 推送方切到信息流格式后会按类别统计</p>
      ) : (
        <div className="mt-3 flex">
          {stats.map(([k, n]) => (
            <Stat key={k} label={labelOf(tags, k)} n={n} />
          ))}
          {rated.length > 0 && <Stat label="仍有效" n={ok} />}
        </div>
      )}
    </Card>
  );
}

function Stat({ label, n }: { label: string; n: number }) {
  return (
    <div className="flex flex-1 flex-col items-center">
      <span className="text-2xl font-bold text-foreground">{n}</span>
      <span className="text-xs text-muted-foreground">{label}</span>
    </div>
  );
}
