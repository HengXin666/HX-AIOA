import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { FEED_ARTICLE_UNTIL, FEED_REFILL_GAP_MS, feedArticleIssues, feedChartIssue, feedReadingMinutes, feedTitleStyle, feedWordCount, parseFeed, type FeedData, type FeedItem } from "@hx-aioa/protocol";
import { FEED_REFILL_ROUTES, refillFor } from "../src/api-feed-refill";
import { CODE_ARTICLE_INVALID, CODE_TITLE_STYLE, feedGuard, feedWarnings } from "../src/feed-guard";
import { call, chatCore, memberWho } from "./chat-core";

// 文章形态 (#896): 协议解析与规则, 服务端过渡期与拒收, 刷到底补货
const SAMPLE = JSON.parse(readFileSync(new URL("../../protocol/fixtures/feed/articles.json", import.meta.url), "utf8")) as { feed: unknown };
const FEED_GROUP = { channel: "信息流", title: "信息流", view: "feed" } as never;
const parsed = (): FeedData => {
  const f = parseFeed(SAMPLE.feed);
  assert.equal(typeof f, "object", String(f));
  return f as FeedData;
};
const articles = () => parsed().items.filter((it) => it.form === "article");
const SHORT: FeedItem = { ...articles()[0]!, body_md: "## 一\n\n只有几句话。\n\n## 二\n\n![图](https://a.com/x.jpg)" };
const BEFORE = FEED_ARTICLE_UNTIL - 1;
const AFTER = FEED_ARTICLE_UNTIL;

test("feed: 样例里的三篇文章都合格, 服务端算好阅读分钟 (推送方写的不算), 短讯带 more", () => {
  const f = parsed();
  for (const it of articles()) {
    assert.deepEqual(feedArticleIssues(it), [], it.title);
    assert.equal(it.reading_minutes, feedReadingMinutes(it.body_md!));
    assert.ok(it.reading_minutes! >= 3);
  }
  const lie = parseFeed({ items: [{ ...(SAMPLE.feed as { items: object[] }).items[0], reading_minutes: 99 }] }) as FeedData;
  assert.notEqual(lie.items[0]!.reading_minutes, 99);
  assert.equal(f.items.find((it) => it.form !== "article")!.more, "ddr5-buy");
});

test("feed: form 只收 brief / article, body_md 只跟着 article, 字数中文按字英文按词", () => {
  assert.match(parseFeed({ items: [{ title: "t", form: "long" }] }) as string, /form 只能是/);
  assert.match(parseFeed({ items: [{ title: "t", body_md: "## x" }] }) as string, /body_md 只在 form/);
  const brief = parseFeed({ items: [{ title: "t", form: "brief" }] }) as FeedData;
  assert.equal(brief.items[0]!.form, undefined, "brief 是默认, 不存");
  assert.equal(feedWordCount("你好，world 2026"), 5);
  assert.equal(feedWordCount("正文\n\n```chart\n{\"type\":\"gauge\",\"value\":1}\n```\n[链接](https://a.com/很长的路径)"), 4, "围栏与链接地址不算");
  assert.equal(feedReadingMinutes("字"), 1);
});

test("feed: 文章规则逐条说出不合格的地方", () => {
  const why = feedArticleIssues({ title: "短", form: "article", body_md: "# 一级\n\n<b>x</b>\n\n![图](http://a.com/x.jpg)\n\n```chart\n{\"type\":\"pie\"}\n```" });
  for (const re of [/标题 1 字/, /缺摘要/, /缺封面/, /正文 \d+ 字/, /二级标题/, /一级标题/, /HTML/, /只收 https/, /chart 围栏: type/]) assert.ok(why.some((w) => re.test(w)), `${re}: ${why.join(" | ")}`);
  assert.deepEqual(feedArticleIssues({ title: "短讯不管", body_md: "x" }), [], "短讯不按文章规则");
  assert.equal(feedChartIssue('{"type":"area","x":"d","series":[{"key":"v"}],"data":[{"d":1,"v":2}]}'), null);
  assert.match(feedChartIssue("{") ?? "", /JSON/);
  assert.match(feedChartIssue('{"type":"bar","x":"d","series":[],"data":[{}]}') ?? "", /series/);
  assert.deepEqual(feedTitleStyle("🔥你在等的 RTX 5070 降价啦↓16%！！"), ["emoji", "箭头", "连用感叹号"]);
  assert.deepEqual(feedTitleStyle("你的 VPS 快到期了"), ['"你的" / "你在等的" 开头']);
  assert.deepEqual(feedTitleStyle("RTX 5070 二手价回到 3599"), []);
});

test("feed-guard: 文章过渡期照收给 article_invalid 警告, 到期整批 422; 合格文章不警告", () => {
  const ok = { feed: parsed() };
  assert.equal(feedGuard(FEED_GROUP, ok, false, undefined, AFTER), null);
  assert.deepEqual(feedWarnings(FEED_GROUP, ok, undefined, BEFORE), []);
  const bad = { feed: { items: [SHORT] } };
  assert.equal(feedGuard(FEED_GROUP, bad, false, undefined, BEFORE), null);
  const w = feedWarnings(FEED_GROUP, bad, undefined, BEFORE);
  assert.deepEqual(w.map((x) => x.code), [CODE_ARTICLE_INVALID]);
  assert.match(w[0]!.text, /正文 \d+ 字, 要 1200 字以上/);
  assert.match(w[0]!.text, /这次照收/);
  const r = feedGuard(FEED_GROUP, bad, false, undefined, AFTER);
  assert.equal(r?.status, 422);
  assert.equal(r?.code, CODE_ARTICLE_INVALID);
  assert.match(r?.text ?? "", /没有发出去/);
});

test("feed-guard: 标题像广告只警告 title_style, 照收", () => {
  const data = { feed: { items: [{ title: "🔥羊毛来了！！", cover: { url: "https://a.com/x.jpg" } }] } };
  assert.equal(feedGuard(FEED_GROUP, data, false, undefined, AFTER), null);
  const w = feedWarnings(FEED_GROUP, data, undefined, AFTER);
  assert.deepEqual(w.map((x) => x.code), [CODE_TITLE_STYLE]);
  assert.match(w[0]!.text, /emoji, 连用感叹号/);
});

function room() {
  const t = chatCore(["u_a", "u_b"]);
  t.rooms.add("信息流", "u_a", "member");
  const patrol = { name: "代逛", sourceId: "agent:1", keyId: "k1", reads: [], created: 1, trigger: { expr: "0 */2 * * *", at: 1 }, lastRun: 1 };
  const local = { name: "本地", sourceId: "agent:2", keyId: "k2", reads: [], created: 1 };
  t.chats.replaceChat({ channel: "信息流", updated: 1, view: "feed", agents: [patrol, local] } as never);
  t.chats.replaceChat({ channel: "聊天", updated: 1, agents: [] } as never);
  t.rooms.add("聊天", "u_a", "member");
  return { t, patrol };
}

test("refill: 群成员刷到底叫一次补货, 15 分钟内再叫 429; 只叫定时巡群, 下一轮 next 带 refill", async () => {
  const { t, patrol } = room();
  const a = memberWho("u_a");
  const PATH = "/api/v1/feed/refill";
  const r = await call(t.core, FEED_REFILL_ROUTES, a, "POST", PATH, { channel: "信息流" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.sent, r.body.waiting], [0, 1], "没接网关的定时巡群等下一轮 next");
  assert.ok((r.body.next as number) - Date.now() > FEED_REFILL_GAP_MS - 5000);
  const again = await call(t.core, FEED_REFILL_ROUTES, a, "POST", PATH, { channel: "信息流" });
  assert.equal(again.status, 429);
  const ask = refillFor(t.core, "信息流", patrol);
  assert.equal(ask?.want, 10);
  assert.equal(refillFor(t.core, "信息流", { ...patrol, lastRun: Date.now() + 1 }), undefined, "这一轮开始在补货之后就不再给");
  assert.equal(refillFor(t.core, "信息流", { keyId: "k2" }), undefined, "不是定时巡群不叫");
  assert.equal((await call(t.core, FEED_REFILL_ROUTES, a, "POST", PATH, { channel: "聊天" })).status, 400, "不是信息流群");
  assert.equal((await call(t.core, FEED_REFILL_ROUTES, memberWho("u_b"), "POST", PATH, { channel: "信息流" })).status, 403, "不是群成员");
  assert.equal((await call(t.core, FEED_REFILL_ROUTES, a, "POST", PATH, {})).status, 400);
});
