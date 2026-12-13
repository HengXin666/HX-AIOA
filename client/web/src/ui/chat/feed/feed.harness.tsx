import { PATH_CHATS, type ChatMeta, type FeedItem, type FeedTag } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import FX from "../../../../../../protocol/fixtures/feed/cards.json";
import { link } from "../../../app/router";
import { chats } from "../../../core/chats";
import { MOCK_USERS } from "../../../core/projects-mock";
import { mockApi, mockSignIn } from "../../dev/harness";
import FeedView from "./FeedView";

// ?mock=feed (#666): 信息流群带走势, 判词与详情的条目; 样例与服务端单测, 安卓截图同一份 protocol/fixtures/feed/cards.json, 时刻平移到现在
// ch=price | oss | care 换群 (默认 price), open=<条目 id> 直接展开那一条 (等于地址 #/chat/<群>/<条目 id>)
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

mockApi(MOCK_USERS[0]!, (path) => {
  if (path === PATH_CHATS) return { chats: CHATS };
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
