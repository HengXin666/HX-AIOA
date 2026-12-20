import { applyFeedSignal, parseFeedSignalWrite, PATH_CHATS, PATH_FEED_SIGNALS, type ChatMeta, type FeedItem, type FeedSignal, type FeedTag } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import FX from "../../../../../../protocol/fixtures/feed/cards.json";
import HOME from "../../../../../../protocol/fixtures/feed/home.json";
import { link } from "../../../app/router";
import { link as conn } from "../../../core/link";
import { FEED_TALK } from "../../../core/feed-expand";
import { projects } from "../../../core/projects";
import { adminRoute } from "../../project/admin-mock";
import { Shell } from "../../Shell";
import { chats } from "../../../core/chats";
import { LEGACY_MARKS_KEY } from "../../../core/feed-signals-model";
import { FEED_SEEN_PREFIX } from "../../../core/feed-seen";
import { MOCK_USERS } from "../../../core/projects-mock";
import { mockApi, mockSignIn } from "../../dev/harness";

// ?mock=feed (#666): 信息流群带走势, 判词与详情的条目; 样例与服务端单测, 安卓截图同一份 protocol/fixtures/feed/cards.json, 时刻平移到现在
// ch=price | oss | care 换群 (默认 price), open=<条目 id> 直接展开那一条 (等于地址 #/chat/<群>/<条目 id>)
// ch=home (#732 首屏按事分组): 样例 protocol/fixtures/feed/home.json (四批推送, 与服务端单测, 安卓 FeedHomeTest 同一份), "上次打开" 在 sinceMin 分钟前;
// 再加 faside=0 收起关系不大的, wrong=<条目 id,...> 预先标了关联错了, fgfold=<组 id> 折起; talk=1 停在聊天视图 (#851, 等于地址 #/chat/<群>/talk); 整个消息栏 (会话列表, 页头分段, 输入框, 右栏) 一起画
// send=ok (#851 盲审): 连接按在线算, 看板里发的话 0.6 秒后回显成自己的消息, 再过 1.5 秒价格 Agent 回一句 (看 已发到聊天 与就地回复); 不给时连接没起, 发送如实失败
// 反馈信号 (#678) 走假服务端: 第一条已收藏, 第二条标了有用, 第四条标了噪音带理由 (在噪音页, 关照群的 "冬季进补"); signals=fail 写入一律失败 (看回滚与重试); legacy=1 本机留一条旧标记 (第三条用过), 打开后搬上服务端
type Fixture = { base: number; tags: FeedTag[]; feeds: { source: string; agoMin: number; items: FeedItem[]; heads?: { goal: string; text: string }[] }[] };
const DATA = FX as unknown as Fixture;
const HOME_FX = HOME as unknown as Fixture & { sinceMin: number };
const MIN = 60_000;
const NAMES = ["price", "oss", "care"] as const;
const TITLES = ["价格盯梢", "开源雷达", "日常关照"];
const HOME_CH = "fd-home";
const q = new URLSearchParams(location.search);
const CH = q.get("ch") === "home" ? HOME_CH : `fd-${NAMES.find((n) => n === q.get("ch")) ?? NAMES[0]}`;
const OPEN = q.get("open");
const NOW = Date.now();
// 走势的最后一个点落在现在
const lastPoint = Math.max(...DATA.feeds.flatMap((f) => f.items.map((it) => it.series?.to ?? 0)));
const SHIFT = NOW - lastPoint;
const shifted = (it: FeedItem): FeedItem => (it.series?.from && it.series.to ? { ...it, series: { ...it.series, from: it.series.from + SHIFT, to: it.series.to + SHIFT } } : it);

const CHATS = [...NAMES.map((n, i) => ({ channel: `fd-${n}`, title: TITLES[i], members: 3, read: 999, updated: NOW, view: "feed", feedTags: DATA.tags })), { channel: HOME_CH, title: "我的信息流", members: 3, read: 999, updated: NOW, view: "feed", feedTags: HOME_FX.tags }] as unknown as ChatMeta[];
// 首屏样例: 时刻平移到现在, 走势最后一点落在推送时刻; 新推送 seq 大
const homeShift = (it: FeedItem, ts: number): FeedItem => (it.series?.from && it.series.to ? { ...it, series: { ...it.series, from: it.series.from - HOME_FX.base + ts, to: it.series.to - HOME_FX.base + ts } } : it);
const HOME_MSGS = [...HOME_FX.feeds]
  .sort((a, b) => b.agoMin - a.agoMin)
  .map((f, i) => {
    const ts = NOW - f.agoMin * MIN;
    return { id: `fh${i}`, seq: i + 1, ts, kind: "event", channel: HOME_CH, priority: "happening", source: { id: `agent:h${i}`, name: f.source }, data: { title: f.items[0]!.title, severity: "info", feed: { source: f.source, items: f.items.map((it) => homeShift(it, ts)), ...(f.heads ? { heads: f.heads } : {}) } } };
  });
const MESSAGES = new Map(
  DATA.feeds.map((f, i) => [
    `fd-${NAMES[i]}`,
    [{ id: `fd${i}`, seq: i + 1, ts: NOW - f.agoMin * MIN, kind: "event", channel: `fd-${NAMES[i]}`, priority: "happening", source: { id: `agent:${i}`, name: f.source }, data: { title: f.items[0]!.title, severity: "info", feed: { source: f.source, items: f.items.map(shifted) } } }],
  ]),
);
MESSAGES.set(HOME_CH, HOME_MSGS as never);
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

for (const item of (q.get("wrong") ?? "").split(",").filter(Boolean)) seed(HOME_CH, item, { rel: "wrong" });
if (CH === HOME_CH) {
  const at = NOW - HOME_FX.sinceMin * MIN;
  localStorage.setItem(FEED_SEEN_PREFIX + HOME_CH, JSON.stringify({ prev: at, at }));
}
if (q.get("legacy") === "1" && firstIds[0]?.[2]) localStorage.setItem(LEGACY_MARKS_KEY, JSON.stringify({ used: [firstIds[0][2]] }));
mockApi(MOCK_USERS[0]!, (path, init, url) => {
  if (path === PATH_CHATS) return { chats: CHATS };
  if (path.startsWith(PATH_FEED_SIGNALS)) return signals(init, url);
  const at = path.indexOf(CHAT_SEG);
  if (at < 0) return adminRoute(path, init, url);
  const [ch, tail] = path.slice(at + CHAT_SEG.length).split("/");
  if (tail === "topics") return { topics: [] };
  if (tail === "presence") return { online: [MOCK_USERS[0]!.id], seen: {} };
  if (tail === "members") return { members: MOCK_USERS.slice(0, 3).map((u) => ({ id: u.id, name: u.name, display: u.display, role: "member", joined: NOW })) };
  if (tail === "messages") {
    const list = MESSAGES.get(decodeURIComponent(ch ?? "")) ?? [];
    return { messages: list, head: ch === HOME_CH ? list.length : DATA.feeds.length };
  }
  return {};
});
const SEND_OK = q.get("send") === "ok";
let echoSeq = 1000;
function mockLink(): void {
  const me = MOCK_USERS[0]!;
  const c = conn as unknown as { start: () => void; state: string; send: (f: { body: { text: string }; channel?: string }) => string | null };
  c.start = () => undefined;
  c.state = "online";
  conn.states.emit("online" as never);
  c.send = (f) => {
    const cid = `m${++echoSeq}`;
    const ch = f.channel ?? CH;
    const at = Date.now();
    const ev = (id: string, src: { id: string; name: string; type?: string }, title: string, ts: number, extra: Record<string, unknown> = {}) => ({ id, seq: ++echoSeq, ts, kind: "event", channel: ch, priority: "happening", source: src, data: { title, severity: "info" }, ...extra });
    setTimeout(() => conn.frames.emit({ t: "ev", ev: ev(`me${cid}`, { id: `user:${me.id}`, name: me.display ?? me.name }, f.body.text, at, { by: me.id, cid }) } as never), 600);
    setTimeout(() => conn.frames.emit({ t: "ev", ev: ev(`re${cid}`, { id: "ctx:price", name: "价格 Agent", type: "ctx" }, "看了京东自营 30 天价: 现在 ¥1,089, 比 12-07 高 5%, 离 11 月高点回落 21%; 目标价 ¥900 还差 17%, 建议再等等, 双旦前后再看一次。", at + 2100) } as never), 2100);
    return cid;
  };
}

const hash = () => (OPEN ? link("chat", CH, OPEN) : q.get("talk") === "1" ? link("chat", CH, FEED_TALK) : link("chat", CH));

export default function FeedHarness() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void (async () => {
      await mockSignIn();
      if (SEND_OK) mockLink();
      chats.attach();
      projects.attach();
      await projects.reload().catch(() => undefined);
      await chats.loadChats().catch(() => undefined);
      location.hash = hash();
      setReady(true);
    })();
  }, []);
  return ready ? <div className="h-screen w-full bg-background"><Shell /></div> : null;
}
