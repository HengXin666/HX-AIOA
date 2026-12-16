import { applyFeedSignal, parseFeedSignalWrite, PATH_CHATS, PATH_FEED_SIGNALS, type ChatMeta, type FeedItem, type FeedSignal, type FeedTag } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import FX from "../../../../../../protocol/fixtures/feed/cards.json";
import { link } from "../../../app/router";
import { chats } from "../../../core/chats";
import { LEGACY_MARKS_KEY } from "../../../core/feed-signals-model";
import { MOCK_USERS } from "../../../core/projects-mock";
import { mockApi, mockSignIn } from "../../dev/harness";
import FeedView from "./FeedView";

// ?mock=feed (#666): 信息流群带走势, 判词与详情的条目; 样例与服务端单测, 安卓截图同一份 protocol/fixtures/feed/cards.json, 时刻平移到现在
// ch=price | oss | care 换群 (默认 price), open=<条目 id> 直接展开那一条 (等于地址 #/chat/<群>/<条目 id>)
// 反馈信号 (#678) 走假服务端: 第一条已收藏, 第二条标了有用, 第四条标了噪音带理由 (在噪音页, 关照群的 "冬季进补"); signals=fail 写入一律失败 (看回滚与重试); legacy=1 本机留一条旧标记 (第三条用过), 打开后搬上服务端
type Fixture = { base: number; tags: FeedTag[]; feeds: { source: string; agoMin: number; items: FeedItem[] }[] };
const DATA = FX as unknown as Fixture;
const MIN = 60_000;
const NAMES = ["price", "oss", "care"] as const;
const TITLES = ["价格盯梢", "开源雷达", "日常关照"];
const q = new URLSearchParams(location.search);
const CH = `fd-${NAMES.find((n) => n === q.get("ch")) ?? NAMES[0]}`;
const OPEN = q.get("open");
const NOW = Date.now();
// 走势的最后一个点落在现在
const lastPoint = Math.max(...DATA.feeds.flatMap((f) => f.items.map((it) => it.series?.to ?? 0)));
const SHIFT = NOW - lastPoint;
const shifted = (it: FeedItem): FeedItem => (it.series?.from && it.series.to ? { ...it, series: { ...it.series, from: it.series.from + SHIFT, to: it.series.to + SHIFT } } : it);

const CHATS = NAMES.map((n, i) => ({ channel: `fd-${n}`, title: TITLES[i], members: 2, read: 999, updated: NOW, view: "feed", feedTags: DATA.tags }) as unknown as ChatMeta);
const MESSAGES = new Map(
  DATA.feeds.map((f, i) => [
    `fd-${NAMES[i]}`,
    [{ id: `fd${i}`, seq: i + 1, ts: NOW - f.agoMin * MIN, kind: "event", channel: `fd-${NAMES[i]}`, priority: "happening", source: { id: `agent:${i}`, name: f.source }, data: { title: f.items[0]!.title, severity: "info", feed: { source: f.source, items: f.items.map(shifted) } } }],
  ]),
);
const CHAT_SEG = "/chats/";
const FAIL = q.get("signals") === "fail";
const firstIds = DATA.feeds.map((f) => f.items.map((it) => it.id ?? it.url ?? ""));
const SIGNALS = new Map<string, FeedSignal>();
let cursor = 0;
const seed = (group: string, item: string | undefined, s: Partial<FeedSignal>) => item && SIGNALS.set(`${group}|${item}`, { group, item, at: NOW, cursor: ++cursor, ...s });
NAMES.forEach((n, i) => {
  seed(`fd-${n}`, firstIds[i]?.[0], { state: "fav", openedAt: NOW });
  seed(`fd-${n}`, firstIds[i]?.[1], { label: "useful" });
  seed(`fd-${n}`, firstIds[i]?.[3], { label: "noise", note: "早就知道了" });
});

function signals(init: RequestInit | undefined, url: URL): unknown {
  if (init?.method !== "POST") {
    const group = url.searchParams.get("group");
    return { signals: [...SIGNALS.values()].filter((s) => s.group === group), cursor: String(cursor), more: false };
  }
  if (FAIL) return Response.json({ error: "假服务端: 写入失败" }, { status: 500 });
  const body = parseFeedSignalWrite(JSON.parse(String(init.body)));
  if (typeof body === "string") return Response.json({ error: body }, { status: 400 });
  const out = body.patches.flatMap((p) => {
    const id = `${p.group}|${p.item}`;
    const cur = SIGNALS.get(id);
    const next = applyFeedSignal(cur ?? null, p, Date.now());
    if (!next) return cur ? [cur] : [];
    const s: FeedSignal = { group: p.group, item: p.item, ...next, at: Date.now(), cursor: ++cursor };
    SIGNALS.set(id, s);
    return [s];
  });
  return { signals: out, changed: out.length };
}

if (q.get("legacy") === "1" && firstIds[0]?.[2]) localStorage.setItem(LEGACY_MARKS_KEY, JSON.stringify({ used: [firstIds[0][2]] }));
mockApi(MOCK_USERS[0]!, (path, init, url) => {
  if (path === PATH_CHATS) return { chats: CHATS };
  if (path.startsWith(PATH_FEED_SIGNALS)) return signals(init, url);
  const at = path.indexOf(CHAT_SEG);
  if (at < 0) return undefined;
  const [ch, tail] = path.slice(at + CHAT_SEG.length).split("/");
  if (tail === "messages") return { messages: MESSAGES.get(decodeURIComponent(ch ?? "")) ?? [], head: DATA.feeds.length };
  return {};
});
if (OPEN) location.hash = link("chat", CH, OPEN);

export default function FeedHarness() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void mockSignIn()
      .then(() => chats.loadChats())
      .then(() => setReady(true));
  }, []);
  return <div className="flex h-dvh w-full">{ready && <div className="min-w-0 flex-1"><FeedView channel={CH} narrow={false} /></div>}</div>;
}
