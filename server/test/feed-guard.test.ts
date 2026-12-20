import assert from "node:assert/strict";
import { test } from "node:test";
import { feedGuard, CODE_FEED_REQUIRED } from "../src/feed-guard";

const FEED_GROUP = { channel: "福利羊毛", title: "福利羊毛", view: "feed" } as never;
const ITEM = { title: "x", kind: "deal" };

test("feed-guard: 普通群不管", () => {
  assert.equal(feedGuard({ channel: "a" } as never, { html: "<div>x</div>" }, false), null);
});

test("feed-guard: 信息流群 Agent 发 HTML 被拒, 错误里带 feed 写法和可用标签", () => {
  const r = feedGuard(FEED_GROUP, { title: "快报", html: "<div>x</div>" }, false);
  assert.equal(r?.status, 422);
  assert.equal(r?.code, CODE_FEED_REQUIRED);
  assert.match(r?.text ?? "", /"feed"/);
  assert.match(r?.text ?? "", /`deal` 福利/);
  assert.match(r?.text ?? "", /## 推送格式: 信息流/, "带上与专属指令同一份推送格式");
});

test("feed-guard: 主人发 HTML 放行, 普通文字放行, feed 校验标签", () => {
  assert.equal(feedGuard(FEED_GROUP, { html: "<div>x</div>" }, true), null);
  assert.equal(feedGuard(FEED_GROUP, { title: "已接入" }, false), null);
  assert.equal(feedGuard(FEED_GROUP, { feed: { items: [ITEM] } }, false), null);
  assert.equal(feedGuard(FEED_GROUP, { feed: { items: [{ ...ITEM, kind: "nope" }] } }, false)?.status, 400);
});

test("feed-guard: 讲价格走势却没带 series 的整批拒收, 带上就放行 (#851)", () => {
  const trend = { ...ITEM, title: "显卡价格走势", summary: "近 90 天从 ¥2999 降到 ¥2599" };
  const r = feedGuard(FEED_GROUP, { feed: { items: [ITEM, trend] } }, false);
  assert.equal(r?.status, 422);
  assert.equal(r?.code, "series_required");
  assert.match(r?.text ?? "", /「显卡价格走势」/);
  assert.match(r?.text ?? "", /"series"/);
  assert.equal(feedGuard(FEED_GROUP, { feed: { items: [{ ...trend, series: { values: [2999, 2599] } }] } }, false), null);
  assert.equal(feedGuard(FEED_GROUP, { feed: { items: [{ ...ITEM, title: "AI 行业趋势", summary: "大模型下半年怎么走" }] } }, false), null, "不讲价格的趋势不拦");
  assert.equal(feedGuard(FEED_GROUP, { feed: { items: [{ ...ITEM, title: "史低 ¥99", summary: "限时到周日" }] } }, false), null, "只报价不讲走势不拦");
});
