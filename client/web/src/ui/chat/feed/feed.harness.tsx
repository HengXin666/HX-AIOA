import { applyFeedSignal, parseFeed, parseFeedSignalWrite, PATH_CHATS, PATH_FEED_REFILL, PATH_FEED_SIGNALS, type ChatMeta, type FeedItem, type FeedSignal, type FeedTag } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import FX from "../../../../../../protocol/fixtures/feed/cards.json";
import HOME from "../../../../../../protocol/fixtures/feed/home.json";
import ARTICLES from "../../../../../../protocol/fixtures/feed/articles.json";
import { link, useLoc } from "../../../app/router";
import { feedArticleKey } from "../../../core/feed-expand";
import { chats } from "../../../core/chats";
import { LEGACY_MARKS_KEY } from "../../../core/feed-signals-model";
import { FEED_SEEN_PREFIX } from "../../../core/feed-seen";
import { MOCK_USERS } from "../../../core/projects-mock";
import { mockApi, mockSignIn } from "../../dev/harness";
import ArticleView from "./ArticleView";
import FeedView from "./FeedView";

// ?mock=feed (#666): 信息流群带走势, 判词与详情的条目; 样例与服务端单测, 安卓截图同一份 protocol/fixtures/feed/cards.json, 时刻平移到现在
// ch=price | oss | care 换群 (默认 price), open=<条目 id> 直接展开那一条 (等于地址 #/chat/<群>/<条目 id>)
// ch=home (#732 首屏按事分组): 样例 protocol/fixtures/feed/home.json (四批推送, 与服务端单测, 安卓 FeedHomeTest 同一份), "上次打开" 在 sinceMin 分钟前;
// 再加 faside=1 展开关系不大的, frel=<条目 id> 展开那条的依据, wrong=<条目 id,...> 预先标了关联错了, fgopen=<组 id> 组里全部展开, fgfold=<组 id> 折起
// 反馈信号 (#678) 走假服务端: 第一条已收藏, 第二条标了有用, 第四条标了噪音带理由 (在噪音页, 关照群的 "冬季进补"); signals=fail 写入一律失败 (看回滚与重试); legacy=1 本机留一条旧标记 (第三条用过), 打开后搬上服务端
type Fixture = { base: number; tags: FeedTag[]; feeds: { source: string; agoMin: number; items: FeedItem[]; heads?: { goal: string; text: string }[] }[] };
const DATA = FX as unknown as Fixture;
const HOME_FX = HOME as unknown as Fixture & { sinceMin: number };
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const NAMES = ["price", "oss", "care"] as const;
const TITLES = ["价格盯梢", "开源雷达", "日常关照"];
const HOME_CH = "fd-home";
// ch=wall (默认, #874 封面墙): cards.json 三批 + home.json 的开源与热点两批 + articles.json 文章一批 (#896) 合成一个 "我的信息流", 带几句群聊 (引用价格那批的第一条, DDR5 那篇文章);
// 文章流 ?fch=文章, 阅读页 #/chat/fd-wall/article/<id>
const WALL_CH = "fd-wall";
const q = new URLSearchParams(location.search);
const CH = q.get("ch") === "home" ? HOME_CH : q.get("ch") && q.get("ch") !== "wall" ? `fd-${NAMES.find((n) => n === q.get("ch")) ?? NAMES[0]}` : WALL_CH;
const OPEN = q.get("open");
const NOW = Date.now();
// 走势的最后一个点落在现在
const lastPoint = Math.max(...DATA.feeds.flatMap((f) => f.items.map((it) => it.series?.to ?? 0)));
const SHIFT = NOW - lastPoint;
const shifted = (it: FeedItem): FeedItem => (it.series?.from && it.series.to ? { ...it, series: { ...it.series, from: it.series.from + SHIFT, to: it.series.to + SHIFT } } : it);

const CHATS = [...NAMES.map((n, i) => ({ channel: `fd-${n}`, title: TITLES[i], members: 2, read: 999, updated: NOW, view: "feed", feedTags: DATA.tags })), { channel: HOME_CH, title: "我的信息流", members: 2, read: 999, updated: NOW, view: "feed", feedTags: HOME_FX.tags }, { channel: WALL_CH, title: "我的信息流", members: 3, read: 999, updated: NOW, view: "feed", feedTags: HOME_FX.tags }] as unknown as ChatMeta[];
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
// 开源条目的封面用仓库社交图 (与推送提示词里写的取法一致)
const ogOf = (it: FeedItem): FeedItem => (it.kind === "oss" && !it.cover && it.url?.startsWith("https://github.com/") ? { ...it, cover: { url: `https://opengraph.githubassets.com/1/${it.url.slice("https://github.com/".length)}`, w: 1200, h: 600, alt: it.title } } : it);
const WALL_FEEDS = [...DATA.feeds.map((f) => ({ ...f, items: f.items.map(shifted) })), ...HOME_FX.feeds.filter((f) => f.items.every((it) => it.kind === "oss" || it.kind === "hot")).map((f) => ({ ...f, items: f.items.map((it) => homeShift(it, NOW - f.agoMin * MIN)) }))].sort((a, b) => b.agoMin - a.agoMin);
const WALL_MSGS: unknown[] = WALL_FEEDS.map((f, i) => ({ id: `fw${i}`, seq: i + 1, ts: NOW - f.agoMin * MIN, kind: "event", channel: WALL_CH, priority: "happening", source: { id: `agent:w${i}`, name: f.source }, data: { title: f.items[0]!.title, severity: "info", feed: { source: f.source, items: f.items.map(ogOf) } } }));
// #853: 同一件价格条目上一季的推送 (接成近半年走势) 与一条版本更新 (不进流), 排在最早
const P0 = DATA.feeds[0]!.items[0]!;
const P0S = shifted(P0).series!;
const QUARTER = P0S.to! - P0S.from!;
const OLD_PRICE: FeedItem = { ...P0, series: { ...P0S, values: P0S.values.map((v, i) => Math.round(v * (0.78 + (0.12 * i) / P0S.values.length))), from: P0S.from! - QUARTER - DAY, to: P0S.from! - DAY } };
const RELEASE: FeedItem = { id: "rel:glance-v0.8", title: "Glance v0.8.0 发布: 新增日历组件", url: "https://github.com/glanceapp/glance/releases/tag/v0.8.0", kind: "oss" };
WALL_MSGS.unshift({ id: "fw-old", seq: 0, ts: NOW - 100 * 24 * 60 * MIN, kind: "event", channel: WALL_CH, priority: "happening", source: { id: "agent:old", name: DATA.feeds[0]!.source }, data: { title: P0.title, severity: "info", feed: { source: DATA.feeds[0]!.source, items: [OLD_PRICE, RELEASE] } } });
// #1151: 下限之前收进库的 2 点走势 (接口现在拒收): 墙上画大字封面, 详情不出图
const TWO_POINT: FeedItem = { id: "price:two-point", title: "金百达 DDR5 6000 16G×2 两次报价", summary: "上周 899, 今天 1069, 只抓到两次价格, 看不出走势。", kind: "price", site: "jd.com", series: { values: [899, 1069], from: NOW - 7 * DAY, to: NOW - 60 * MIN, label: "到手价", currency: "CNY" } };
WALL_MSGS.push({ id: "fw-two", seq: WALL_MSGS.length + 1, ts: NOW - 50 * MIN, kind: "event", channel: WALL_CH, priority: "happening", source: { id: "agent:two", name: DATA.feeds[0]!.source }, data: { title: TWO_POINT.title, severity: "info", feed: { source: DATA.feeds[0]!.source, items: [TWO_POINT] } } });
const priceBatch = WALL_MSGS.find((m) => (m as { source: { name: string } }).source.name === DATA.feeds[0]!.source) as { seq: number; id: string; data: { title: string } };
const say = (seq: number, who: string, text: string, ago: number, reply?: boolean) => ({ id: `fwc${seq}`, seq, ts: NOW - ago * MIN, kind: "event", channel: WALL_CH, priority: "happening", source: { id: `user:${who}`, name: who }, by: `u_${seq}`, data: { title: text, severity: "info" }, ...(reply ? { reply: { seq: priceBatch.seq, id: priceBatch.id, src: DATA.feeds[0]!.source, text: priceBatch.data.title } } : {}) });
// 文章 (#896): protocol/fixtures/feed/articles.json 一批 (三篇文章 + 一条指向长文的短讯) 排在最新, 过 parseFeed 拿到服务端算的阅读分钟, 标签换成本群的; 群里一句引用 DDR5 那篇
const ART = parseFeed((ARTICLES as { feed: unknown }).feed) as { source?: string; items: FeedItem[] };
const ART_SEQ = WALL_MSGS.length + 1;
WALL_MSGS.push({ id: "fwa", seq: ART_SEQ, ts: NOW - 40 * MIN, kind: "event", channel: WALL_CH, priority: "happening", source: { id: "agent:wa", name: ART.source }, data: { title: ART.items[0]!.title, severity: "info", feed: { source: ART.source, items: ART.items.map((it, i) => ({ ...it, kind: it.kind === "deal" ? "price" : (it.kind ?? "hot"), at: NOW - (40 + i * 90) * MIN })) } } });
const artSay = (seq: number, who: string, text: string, ago: number) => ({ id: `fwc${seq}`, seq, ts: NOW - ago * MIN, kind: "event", channel: WALL_CH, priority: "happening", source: { id: `user:${who}`, name: who }, by: `u_${seq}`, data: { title: text, severity: "info" }, reply: { seq: ART_SEQ, id: "fwa", src: ART.source, text: ART.items[0]!.title } });
WALL_MSGS.push(artSay(WALL_MSGS.length + 1, "恒心", `> ${ART.items[0]!.title}\n那 8000 档是不是可以先上 16G×2, 明年再加?`, 20), artSay(WALL_MSGS.length + 2, "价格观察", `> ${ART.items[0]!.title}\n可以。6000 C30 两根以后再插两根会降到 5200 左右, 想以后加的话这次直接买 24G×2 更划算, 差 530 元。`, 19));
WALL_MSGS.push(say(WALL_MSGS.length + 1, "恒心", `> ${DATA.feeds[0]!.items[0]!.title}\n再跌到 900 以下我就收两条。`, 8, true), say(WALL_MSGS.length + 2, "小A", "拼多多百亿补贴那家 1029, 比京东便宜 40", 3));
MESSAGES.set(WALL_CH, WALL_MSGS as never);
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
  if (path === PATH_FEED_REFILL) return { sent: 0, waiting: 1, next: Date.now() + 15 * MIN };
  const at = path.indexOf(CHAT_SEG);
  if (at < 0) return undefined;
  const [ch, tail] = path.slice(at + CHAT_SEG.length).split("/");
  if (tail === "messages") {
    const list = MESSAGES.get(decodeURIComponent(ch ?? "")) ?? [];
    return { messages: list, head: ch === HOME_CH || ch === WALL_CH ? list.length : DATA.feeds.length };
  }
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
  const article = feedArticleKey(useLoc());
  return <div className="flex h-dvh w-full">{ready && <div className="min-w-0 flex-1">{article ? <ArticleView channel={CH} id={article} /> : <FeedView channel={CH} narrow={false} />}</div>}</div>;
}
