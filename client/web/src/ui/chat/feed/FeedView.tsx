import { Tabs, TabsList, TabsTrigger } from "@hx/ui/ui/tabs";
import { Card } from "@hx/ui/ui/card";
import { feedTagsOf, type FeedTag } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Check } from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { kitToast } from "../../kit/feedback";
import { useChats } from "../../../app/hooks";
import { nav, useLoc } from "../../../app/router";
import { feedExpand, feedExpandedKey } from "../../../core/feed-expand";
import { chats, titleOf } from "../../../core/chats";
import { LOCALE, TXT_LOAD_MORE } from "../../../core/constants";
import { feedEntries, feedMarks, labelOf, MARK_STAR, MARK_USED, TAG_OTHER, type FeedEntry } from "../../../core/feed-items";
import { PageHeader } from "../../kit/Panes";
import { KitLoading, KitChips } from "../../kit";
import { FeedCard } from "./FeedCard";

const TABS = ["今天", "全部", "收藏", "用过"] as const;
type Tab = (typeof TABS)[number];
const LIVE = new Set(["ok", "go"]);
const MAX_STATS = 4;

const startOfDay = () => new Date(new Date().setHours(0, 0, 0, 0)).getTime();
const useMarks = () => useSyncExternalStore((fn) => feedMarks.changed.on(fn), () => feedMarks.version);

// 信息流群 (对照安卓 feed/FeedView.kt): 群里所有推送按条目平铺; 今天 / 全部 / 收藏 / 用过, 类别筛选, 只看有效
// 展开哪一条记在地址里 (切点 ui.feed.expand, #666): #/chat/<群>/<条目 key>, 刷新, 前进后退, 发链接都能回到展开状态
export default function FeedView({ channel, narrow, onPane }: { channel: string; narrow: boolean; onPane?: () => void }) {
  useChats();
  useMarks();
  const meta = chats.meta(channel);
  const thread = chats.thread(channel);
  const tags = feedTagsOf(meta).tags;
  const [tab, setTab] = useState<Tab>("今天");
  const [kind, setKind] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const open = feedExpandedKey(useLoc());

  useEffect(() => {
    void chats.loadThread(channel).catch((e: Error) => kitToast.error(e.message));
  }, [channel]);
  const top = thread?.items[thread.items.length - 1]?.seq ?? 0;
  useEffect(() => {
    if (meta) chats.markRead(channel);
  }, [channel, top, meta]);

  const all = useMemo(() => feedEntries(thread?.items ?? []), [thread?.items]);
  const today = startOfDay();
  const inTab = all.filter((e) => (tab === "今天" ? e.ts >= today : tab === "收藏" ? feedMarks.has(MARK_STAR, e.key) : tab === "用过" ? feedMarks.has(MARK_USED, e.key) : true));
  const kinds = [...tags.map((t) => t.id), ...[...new Set(all.map((e) => e.kind))].filter((k) => !tags.some((t) => t.id === k))];
  const shown = inTab.filter((e) => (kind === null || e.kind === kind) && (!live || LIVE.has(feedMarks.status(e) ?? "")));

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader title={meta ? titleOf(meta) : channel} sub="信息流" back={narrow ? () => nav("chat") : undefined} actions={onPane && <Button size="sm" variant="ghost" onClick={onPane}>群资料</Button>} />
      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)} className="px-3 pt-2">
        <TabsList variant="line">
          {TABS.map((t) => (
            <TabsTrigger key={t} value={t}>
              {t}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <div className="flex gap-1 overflow-x-auto px-3 py-2">
        <KitChips label="类别" all allCount={inTab.length} value={kind} onChange={setKind} options={kinds.flatMap((k) => { const n = inTab.filter((e) => e.kind === k).length; return n > 0 ? [{ value: k, label: labelOf(tags, k), count: n }] : []; })} />
        {all.some((e) => e.status) && (
          <Button size="xs" variant={live ? "secondary" : "ghost"} onClick={() => setLive(!live)}>
            <Check />
            只看有效
          </Button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-6">
        <div className="mx-auto grid max-w-5xl gap-3 [grid-template-columns:repeat(auto-fill,minmax(320px,1fr))]">
          {tab === "今天" && inTab.length > 0 && <Today items={inTab} kinds={kinds} tags={tags} />}
          {!thread && <KitLoading />}
          {thread && shown.length === 0 && <p className="col-span-full p-10 text-center text-sm text-muted-foreground">{tab === "收藏" ? "还没有收藏, 点条目右上角的星标收藏" : "这里还没有内容"}</p>}
          {shown.map((e) => (
            <FeedCard key={e.key} e={e} tags={tags} open={open === e.key} onOpen={(v) => feedExpand({ channel, key: e.key, open: v })} />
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
    </div>
  );
}

function Today({ items, kinds, tags }: { items: FeedEntry[]; kinds: string[]; tags: FeedTag[] }) {
  const stats = kinds.map((k) => [k, items.filter((e) => e.kind === k).length] as const).filter(([, n]) => n > 0).slice(0, MAX_STATS);
  const rated = items.filter((e) => e.status);
  const ok = rated.filter((e) => LIVE.has(feedMarks.status(e) ?? "")).length;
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
