import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { FEED_SERIES_MIN, FEED_VISUAL_UNTIL, feedSeriesDrawable, feedPointName, feedPointTip, feedSeriesStats, feedStepPct, feedTrendTone, feedSeriesTimes, feedShape, feedValueText, MAX_FEED_DETAIL_BYTES, parseFeed, PATH_MESSAGES, type ChatMeta, type Envelope, type FeedData, type FeedItem, type FeedTag } from "@hx-aioa/protocol";
import { EVENT_ROUTES } from "../src/api-events";
import type { Principal } from "../src/core";
import { CODE_FEED_REQUIRED, feedAsRaw } from "../src/feed-guard";
import type { ApiFail } from "../src/http";
import { call, chatCore } from "./chat-core";

// #666: 条目带走势 (series), 判词 (verdict), 只读详情 (detail); 样例与两端截图同一份
type Fixture = { base: number; tags: FeedTag[]; feeds: { source: string; items: FeedItem[] }[]; shapes: Record<string, string> };
const FX = JSON.parse(readFileSync(new URL("../../protocol/fixtures/feed/cards.json", import.meta.url), "utf8")) as Fixture;
const PRICE = FX.feeds[0]!.items[0]!;
const OSS = FX.feeds[1]!.items[0]!;
const one = (extra: Record<string, unknown>) => parseFeed({ items: [{ title: "x", ...extra }] });
const err = (extra: Record<string, unknown>) => {
  const r = one(extra);
  assert.equal(typeof r, "string", `应当拒收: ${JSON.stringify(extra).slice(0, 120)}`);
  return r as string;
};

test("feed-cards: 样例全部通过, 新字段原样保留", () => {
  for (const f of FX.feeds) {
    const r = parseFeed(f);
    assert.ok(typeof r !== "string", String(r));
    assert.deepEqual(r.items, f.items.map((it) => ({ ...it, site: it.site ?? new URL(it.url!).hostname })));
  }
});

test("feed-cards: 老条目不带新字段时输出不变", () => {
  const r = one({ summary: "s" }) as FeedData;
  assert.deepEqual(r.items[0], { title: "x", summary: "s" });
});

const V = [1, 2, 3, 4, 5, 6, 7];

test("feed-cards: series 的点数, 数字, 时刻, 单位与参考线", () => {
  assert.match(err({ series: { values: [1] } }), /series\.values 只有 1 个点, 走势至少 7 个/);
  // #1151: 两个点连不成走势, 接口直接拒收 (少于 FEED_SERIES_MIN 个)
  assert.match(err({ series: { values: [899, 1069] } }), /series\.values 只有 2 个点, 走势至少 7 个/);
  assert.match(err({ series: { values: V.slice(0, FEED_SERIES_MIN - 1) } }), /走势至少 7 个/);
  assert.ok(typeof one({ series: { values: V } }) !== "string");
  assert.match(err({ series: { values: Array(241).fill(1) } }), /series\.values/);
  assert.match(err({ series: { values: [...V.slice(1), "2"] } }), /series\.values/);
  assert.match(err({ series: { values: [...V.slice(1), Number.NaN] } }), /series\.values/);
  assert.match(err({ series: { values: V, at: [1_700_000_000_000] } }), /series\.at/);
  assert.match(err({ series: { values: V, at: [...V.slice(2).map((_, i) => 1_700_000_000_000 + i), 1_700_000_100_000, 1_700_000_000_000] } }), /series\.at.*递增/);
  assert.match(err({ series: { values: V, from: 1_700_000_000_000 } }), /from \/ to/);
  assert.match(err({ series: { values: V, from: 1_700_000_100_000, to: 1_700_000_000_000 } }), /from \/ to/);
  assert.match(err({ series: { values: V, currency: "cny" } }), /currency/);
  assert.match(err({ series: { values: V, low: { value: "1" } } }), /series\.low/);
  const ok = one({ series: { values: [10, 20, 15, 12, 14, 18, 16], from: Date.UTC(2026, 11, 1), to: Date.UTC(2026, 11, 7), unit: "GB", high: { value: 20 } } }) as FeedData;
  const s = ok.items[0]!.series!;
  assert.deepEqual(feedSeriesTimes(s), [1, 2, 3, 4, 5, 6, 7].map((d) => Date.UTC(2026, 11, d)));
  assert.deepEqual(s.high, { value: 20 });
  assert.equal(feedValueText(s, 1241), "1,241 GB");
  assert.equal(feedValueText({ currency: "CNY" }, 980), "¥980");
  assert.equal(feedSeriesTimes({ values: [1, 2] }), null);
  // 库里的旧数据 (下限之前收的 2 点走势) 两端不画图: 不算走势卡
  assert.equal(feedSeriesDrawable({ values: [899, 1069] }), false);
  assert.equal(feedSeriesDrawable({ values: V }), true);
  assert.equal(feedShape({ series: { values: [899, 1069] } }), "brief");
  assert.equal(feedShape({ series: { values: V } }), "trend");
});

test("feed-cards: 卡片上的几个数从走势算", () => {
  const st = feedSeriesStats(PRICE.series!);
  assert.deepEqual([st.last, st.min, st.max], [980, 860, 1241]);
  assert.equal(Math.round(st.change * 100), 9);
});

test("feed-cards: verdict 短, 语气只认插件界面的 tone", () => {
  assert.match(err({ verdict: { text: "" } }), /verdict\.text/);
  assert.match(err({ verdict: { text: "这是一个太长太长的判词啊啊" } }), /verdict\.text/);
  assert.match(err({ verdict: { text: "等", tone: "red" } }), /verdict\.tone/);
  assert.deepEqual((one({ verdict: { text: " 等 ", tone: "warning" } }) as FeedData).items[0]!.verdict, { text: "等", tone: "warning" });
});

test("feed-cards: detail 走插件界面校验, 只读, 有上限", () => {
  assert.match(err({ detail: [] }), /detail/);
  assert.match(err({ detail: [{ t: "nope" }] }), /detail: nodes\[0\]/);
  assert.match(err({ detail: [{ t: "image", url: "http://x.test/a.png" }] }), /detail/);
  assert.match(err({ detail: [{ t: "actions", items: [{ call: "buy", label: "买" }] }] }), /只读/);
  assert.match(err({ detail: [{ t: "banner", text: "x", tone: "primary", action: { call: "go", label: "去" } }] }), /只读/);
  assert.match(err({ detail: [{ t: "list", rows: [{ id: "r", title: "x", toggle: { on: true, action: { call: "t", label: "t" } } }] }] }), /只读/);
  assert.match(err({ detail: [{ t: "form", id: "f", fields: [], actions: [{ call: "s", label: "存" }] }] }), /只读/);
  const big = Array.from({ length: 80 }, () => ({ t: "text", text: "长".repeat(480) }));
  assert.ok(JSON.stringify(big).length > MAX_FEED_DETAIL_BYTES);
  assert.match(err({ detail: big }), /超过 32000 字节/);
});

test("feed-cards: 一条消息里 series 与 detail 合计有上限", () => {
  const detail = Array.from({ length: 12 }, () => ({ t: "text", text: "长".repeat(480) }));
  const items = Array.from({ length: 30 }, (_, i) => ({ id: `i${i}`, title: `条目 ${i}`, detail }));
  assert.match(parseFeed({ items }) as string, /合计超过 128000 字节/);
  assert.ok(typeof parseFeed({ items: items.slice(0, 10) }) !== "string");
});

const G = "fd-price";
const SRC = "s_price";

function feedHub() {
  const t = chatCore();
  t.chats.replaceChat({ channel: G, title: "价格盯梢", view: "feed", feedTags: FX.tags } as unknown as ChatMeta);
  Object.assign(t.core, { registry: { source: (id: string) => (id === SRC ? { id: SRC, name: "价格 Agent", type: "agent", channel: G } : null) } });
  const ingest = t.core.pipeline.fromInput.bind(t.core.pipeline);
  t.core.pipeline.fromInput = (input, origin, route) => ingest(input, origin, route ?? { action: "push", channels: ["ws"], reason: "测试" });
  const who = { owner: false, key: { id: "k1", name: "价格 Agent", sourceId: SRC, scopes: ["messages:send", "events:read"], channels: [G] } } as unknown as Principal;
  return { t, post: (body: Record<string, unknown>) => call(t.core, EVENT_ROUTES, who, "POST", PATH_MESSAGES, { channel: G, ...body }) };
}

test("feed-cards: 2 个点的走势整批 400 拒收, 不入库 (#1151)", async () => {
  const { t, post } = feedHub();
  const before = t.store.size;
  const r = await post({ feed: { source: "价格 Agent", items: [{ ...PRICE, series: { values: [899, 1069], from: "2026-12-16", to: "2026-12-23", label: "到手价", currency: "CNY" } }] } });
  assert.equal(r.status, 400, JSON.stringify(r.body));
  assert.match(JSON.stringify(r.body), /series\.values 只有 2 个点, 走势至少 7 个/);
  assert.equal(t.store.size, before);
});

test("feed-cards: 信息流群收带 series / detail 的 feed, 存下的条目与发的一致", async () => {
  const { t, post } = feedHub();
  const r = await post({ feed: { source: "价格 Agent", items: [PRICE, OSS] } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const saved = (t.store.get(r.body.id as string) as Envelope & { data: { feed: FeedData; title: string } }).data;
  assert.deepEqual(saved.feed.items[0]!.series, PRICE.series);
  assert.deepEqual(saved.feed.items[0]!.verdict, PRICE.verdict);
  assert.deepEqual(saved.feed.items[1]!.detail, OSS.detail);
  assert.match(saved.title, /价格 Agent 新到 2 条/);
});

test("feed-cards: 定时巡群关了 回复按信息流展示 (#710) 时按原文存, 开着照旧拆卡; 主人发的不受影响", async () => {
  const { t, post } = feedHub();
  const agent = { keyId: "k1", sourceId: SRC, name: "价格 Agent", reads: [G], created: 1 };
  const meta = t.chats.chat(G)!;
  t.chats.replaceChat({ ...meta, agents: [{ ...agent, feed: false }] });
  const off = await post({ feed: { source: "价格 Agent", items: [PRICE] } });
  const raw = (t.store.get(off.body.id as string) as Envelope & { data: { feed?: FeedData; summary?: string } }).data;
  assert.equal(raw.feed, undefined, "不画成卡片");
  assert.ok(raw.summary?.startsWith("```json\n") && raw.summary.includes(PRICE.title), "正文是推送的原文");
  t.chats.replaceChat({ ...meta, agents: [agent] });
  const on = await post({ feed: { source: "价格 Agent", items: [PRICE] } });
  assert.ok((t.store.get(on.body.id as string) as Envelope & { data: { feed?: FeedData } }).data.feed, "默认开");
});

test("feed-cards: 信息流群照旧拒收 HTML 卡片, 详情带动作报 400", async () => {
  const { post } = feedHub();
  await assert.rejects(post({ text: "快报", html: "<div>x</div>" }), (e: ApiFail) => e.status === 422 && e.code === CODE_FEED_REQUIRED);
  const act = await post({ feed: { items: [{ ...OSS, detail: [{ t: "actions", items: [{ call: "star", label: "加星" }] }] }] } });
  assert.equal(act.status, 400);
  assert.match(String(act.body.error ?? act.body.message ?? JSON.stringify(act.body)), /只读/);
});

test("feed-cards: why / quote / attention (#710) 原样保留, 超长或取值不对拒收", () => {
  const r = one({ why: " 你说过等到 ¥900 ", quote: { text: " 金句 ", where: " 23 楼 " }, attention: "interrupt" }) as FeedData;
  assert.deepEqual(r.items[0], { title: "x", why: "你说过等到 ¥900", quote: { text: "金句", where: "23 楼" }, attention: "interrupt" });
  assert.match(err({ why: "长".repeat(201) }), /items\[0\]\.why/);
  assert.match(err({ quote: "金句" }), /items\[0\]\.quote/);
  assert.match(err({ quote: { text: "" } }), /\.quote/);
  assert.match(err({ quote: { text: "x", where: "楼".repeat(21) } }), /\.quote/);
  assert.match(err({ attention: "urgent" }), /attention 只能是 interrupt \/ glance \/ deep/);
});

test("feed-cards: 卡片样子按注意力分层 (#710), 与样例 shapes 一致 (安卓 FeedDeepTest 核对同一张表)", () => {
  const all = FX.feeds.flatMap((f) => f.items);
  assert.equal(Object.keys(FX.shapes).length, all.length, "样例里每条都写了样子");
  for (const it of all) assert.equal(feedShape(it), FX.shapes[it.id!], it.id);
  assert.equal(feedShape({ attention: "deep" }), "deep");
  assert.equal(feedShape({ attention: "interrupt", series: PRICE.series }), "interrupt", "打断优先于走势");
  assert.equal(feedShape({}), "brief");
});

// 读数文字两端同一句 (#710, 安卓 FeedDeepTest 读数文字): 有日期写日期, 没日期不写 "第 N 个点", 第一个点没有环比
test("迷你走势读数: 日期 · 数值 · 环比", () => {
  const s = { values: [1000, 1060, 989], label: "到手价", currency: "CNY" };
  assert.equal(feedPointTip(s, 2, "12-03"), "12-03 · 到手价 ¥989 · 环比 -6.7%");
  assert.equal(feedPointTip(s, 0), "最早 · 到手价 ¥1,000");
  assert.equal(feedPointTip(s, 1), "1 次前 · 到手价 ¥1,060 · 环比 +6.0%");
  assert.equal(feedPointName(3, 2), "最新");
});

// 环比写法 (#727, 安卓 FeedDeepTest 环比写法): 10% 以内一位小数, 以上取整, 舍入后为 0 写 "持平"
test("环比: 一位小数与持平", () => {
  assert.deepEqual([0.006, -0.032, 0, 0.0004, -0.0004, 0.12, -0.0996, 0.0996].map(feedStepPct), ["+0.6%", "-3.2%", "持平", "持平", "持平", "+12%", "-10%", "+10%"]);
  assert.equal(feedPointTip({ values: [100, 100.04], label: "价" }, 1), "最新 · 价 100.04 · 环比 持平");
});

// 走势标记的语气 (#727, 安卓 FeedDeepTest): 近段回落是 success, 否则跟判词语气, 没判词是 muted
test("走势标记: 近段回落绿, 上涨跟判词", () => {
  assert.equal(feedTrendTone(PRICE.series!, PRICE.verdict), "success", "DDR5 起点到现在 +9%, 但近段在回落");
  assert.equal(feedTrendTone({ values: [60, 62, 66, 70, 75] }, { tone: "primary" }), "primary", "持仓上涨跟判词, 不用警示色");
  assert.equal(feedTrendTone({ values: [60, 62, 66, 70, 75] }), "muted");
  assert.equal(feedTrendTone({ values: [10, 11, 12] }, { tone: "warning" }), "warning");
});

// 关掉回复按信息流展示后的截图样例 (protocol/fixtures/feed/raw-off.json) 就是 feedAsRaw 的输出
test("raw-off 样例与 feedAsRaw 一致", () => {
  const fx = JSON.parse(readFileSync(new URL("../../protocol/fixtures/feed/raw-off.json", import.meta.url), "utf8")) as { poll: string };
  const feed = JSON.parse(fx.poll.slice("```json\n".length, -"\n```".length)) as FeedData;
  const data = { title: "x", severity: "info", feed } as unknown as Parameters<typeof feedAsRaw>[1];
  feedAsRaw({ feed: false }, data);
  assert.equal((data as { summary?: string }).summary, fx.poll);
});

test("feed-cards: 缺图的条目过渡期照收并带 visual_missing 警告, 到期后 422 (#874)", async () => {
  const { post } = feedHub();
  const one = { feed: { items: [{ title: "没有图的一条", kind: PRICE.kind }] } };
  // 到期后拒收是抛出 ApiFail (同上面的 422 用例), 不是回 422 的响应
  if (Date.now() >= FEED_VISUAL_UNTIL) return void (await assert.rejects(post(one), (e: ApiFail) => e.status === 422));
  const r = await post(one);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(((r.body.warnings ?? []) as { code: string }[]).map((x) => x.code), ["visual_missing"]);
});
