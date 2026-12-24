import assert from "node:assert/strict";
import { test } from "node:test";
import { feedIsNotice, feedIsRelease, feedMergeSeries, feedSeriesDays, feedSeriesRange } from "@hx-aioa/protocol";

// #853: 版本更新不进信息流, 同一条目历次推送的走势接成一条
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 5, 1);

test("版本更新认得出, 别的不误伤", () => {
  for (const title of ["Claude Code v2.1.0 发布", "[HX-AIOA] 发布 v0.9.19 cli", "VS Code 1.96 更新了什么", "Bun 1.2 is out", "新版本: Cursor 0.45"]) assert.equal(feedIsRelease({ title }), true, title);
  assert.equal(feedIsRelease({ title: "看这个", url: "https://github.com/a/b/releases/tag/v1.0" }), true);
  for (const title of ["DDR5 32GB 到手价 ¥899, 比上周低 2.5%", "RTX 4090 价格更新", "某站送 5.5 元额度", "免费领 Claude 一个月"]) assert.equal(feedIsRelease({ title }), false, title);
  assert.equal(feedIsRelease({ title: "Rust 1.84 发布, 逐条读懂", form: "article", body_md: "正文" }), false);
});

test("指令更新按来源不进信息流 (#18843), 别的来源不误伤", () => {
  assert.equal(feedIsNotice("system:guide"), true);
  for (const id of [undefined, "", "system:gh", "plugin:market", "agent:k1", "user:u1", "system:guide2"]) assert.equal(feedIsNotice(id), false, String(id));
  // 指令版本是哈希, 标题猜不出来, 所以必须按来源认
  assert.equal(feedIsRelease({ title: "小助手 的专属指令已更新到 3f9c2a1e: 下次干活前先运行 hxaioa guide --ack" }), false);
});

test("两次各两个点的推送接成四个点, 同一天取新的", () => {
  const old = { values: [900, 880], at: [T0, T0 + 30 * DAY], currency: "CNY" };
  const mid = { values: [870, 860], at: [T0 + 60 * DAY, T0 + 90 * DAY], currency: "CNY" };
  const head = { values: [861, 850], from: T0 + 90 * DAY, to: T0 + 180 * DAY, currency: "CNY", label: "到手价" };
  const m = feedMergeSeries([head, mid, old])!;
  assert.deepEqual(m.values, [900, 880, 870, 861, 850]);
  assert.equal(m.label, "到手价");
  assert.equal(m.from, undefined);
  assert.equal(feedSeriesDays(m), 180);
});

test("单位不同或没有时刻不接", () => {
  const head = { values: [1, 2], from: T0, to: T0 + DAY, unit: "GB" };
  assert.deepEqual(feedMergeSeries([head, { values: [5, 6], at: [T0 - 9 * DAY, T0 - 8 * DAY] }]), head);
  const shape = { values: [1, 2, 3] };
  assert.equal(feedMergeSeries([shape, head]), shape);
});

test("区间截取至少留两个点", () => {
  const s = { values: [1, 2, 3, 4], at: [T0, T0 + 100 * DAY, T0 + 170 * DAY, T0 + 180 * DAY] };
  assert.deepEqual(feedSeriesRange(s, 30, T0 + 180 * DAY).values, [3, 4]);
  assert.deepEqual(feedSeriesRange(s, 1, T0 + 400 * DAY).values, [3, 4]);
  assert.equal(feedSeriesRange(s, 0), s);
});
