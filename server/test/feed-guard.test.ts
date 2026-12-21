import assert from "node:assert/strict";
import { test } from "node:test";
import { FEED_VISUAL_UNTIL, parseFeed } from "@hx-aioa/protocol";
import { feedGuard, feedWarnings, CODE_FEED_REQUIRED, CODE_VISUAL_MISSING, CODE_VISUAL_REQUIRED } from "../src/feed-guard";

const FEED_GROUP = { channel: "福利羊毛", title: "福利羊毛", view: "feed" } as never;
const COVER = { url: "https://opengraph.githubassets.com/1/glanceapp/glance", w: 1200, h: 600 };
const ITEM = { title: "x", kind: "deal", cover: COVER };
const BARE = { title: "裸条目", kind: "deal" };
const BEFORE = FEED_VISUAL_UNTIL - 1;
const AFTER = FEED_VISUAL_UNTIL;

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

test("feed-guard: 缺图过渡期 (#874) 照收只给 visual_missing 警告, 点名条目; 有封面或走势的不警告", () => {
  assert.equal(feedGuard(FEED_GROUP, { feed: { items: [BARE] } }, false, undefined, BEFORE), null);
  const w = feedWarnings(FEED_GROUP, { feed: { items: [ITEM, BARE] } }, undefined, BEFORE);
  assert.equal(w.length, 1);
  assert.equal(w[0]!.code, CODE_VISUAL_MISSING);
  assert.match(w[0]!.text, /1 条既没有 `cover` 也没有 `series`: "裸条目"/);
  assert.match(w[0]!.text, /这次照收/);
  const priced = { title: "价", kind: "deal", series: { values: [1, 2] } };
  assert.deepEqual(feedWarnings(FEED_GROUP, { feed: { items: [ITEM, priced] } }, undefined, BEFORE), []);
  assert.deepEqual(feedWarnings({ channel: "a" } as never, { feed: { items: [BARE] } }, undefined, BEFORE), [], "普通群不管");
});

test("feed-guard: 过渡期结束后缺图整批 422 visual_required, 不再警告", () => {
  const r = feedGuard(FEED_GROUP, { feed: { items: [ITEM, BARE] } }, false, undefined, AFTER);
  assert.equal(r?.status, 422);
  assert.equal(r?.code, CODE_VISUAL_REQUIRED);
  assert.match(r?.text ?? "", /没有发出去/);
  assert.equal(feedGuard(FEED_GROUP, { feed: { items: [ITEM] } }, false, undefined, AFTER), null);
  assert.deepEqual(feedWarnings(FEED_GROUP, { feed: { items: [BARE] } }, undefined, AFTER), []);
});

test("feed: cover 只收 https, w / h 成对的正整数才留, alt 去空白", () => {
  const ok = parseFeed({ items: [{ title: "t", cover: { ...COVER, alt: " 截图 " } }] });
  assert.deepEqual(typeof ok !== "string" && ok.items[0]!.cover, { ...COVER, alt: "截图" });
  assert.match(parseFeed({ items: [{ title: "t", cover: { url: "http://a.com/x.png" } }] }) as string, /cover 需要/);
  assert.match(parseFeed({ items: [{ title: "t", cover: { url: COVER.url, w: -1 } }] }) as string, /w \/ h 需要正整数/);
  const half = parseFeed({ items: [{ title: "t", cover: { url: COVER.url, w: 10 } }] });
  assert.deepEqual(typeof half !== "string" && half.items[0]!.cover, { url: COVER.url });
});
