// #1158 P3: 额度用完的行写恢复时刻 (UTC+8), 换人候选跳过额度用完的
import assert from "node:assert/strict";
import { test } from "node:test";
import { quotaText } from "../src/ctx-dispatch.mjs";
import { candidatesOf } from "../src/ctx-failover.mjs";

test("额度用完: 写 额度用完, 月-日 时:分 恢复 (UTC+8); 没给时刻只写 额度用完", () => {
  assert.equal(quotaText({ quotaOut: true, quotaLeft: 0, quotaResetAt: Date.UTC(2026, 11, 24, 0, 0) }), " 额度用完, 12-24 08:00 恢复");
  assert.equal(quotaText({ quotaOut: true }), " 额度用完");
  assert.equal(quotaText({ quotaLeft: 40 }), " 已用 60%");
  assert.equal(quotaText({ quotaLeft: 10 }), " 已用 90% (超过 85%, 不自动派)", "#1495 超过 85% 标出来");
});

// #1589: 换人候选里额度充足的压过已接入的小额度
test("换人候选: 额度充足的排前, 总量写成 k / M, 只有百分比的标总量未知", () => {
  const M = (daily, used = 0) => [{ label: "今日额度", used, limit: daily, unit: "token" }];
  const list = [{ gateway: "g", agentId: "s", name: "小", busy: false, attached: true, quotaLeft: 100, quotaMeters: M(75_000) }, { gateway: "g", agentId: "b", name: "大", busy: false, quotaLeft: 60, quotaMeters: M(8_000_000, 3_200_000) }];
  const c = candidatesOf(list, { gateway: "g", agentId: "x" }, new Set());
  assert.equal(c.reduce((x, y) => (y.left > x.left ? y : x)).name, "大");
  assert.equal(quotaText(list[1]), " 已用 40% (今日额度 3.2M/8M)");
  assert.equal(quotaText({ quotaLeft: 100, quotaMeters: [{ label: "本周", used: 0, limit: 100, unit: "percent" }] }), " 已用 0% (本周 用了 0%) [总量未知]");
});

test("换人候选: 标了 quotaOut 的不进 (哪怕读数还剩)", () => {
  const list = [{ gateway: "g", agentId: "a", name: "甲", busy: false, quotaLeft: 90, quotaOut: true }, { gateway: "g", agentId: "b", name: "乙", busy: false, quotaLeft: 30, quotaMeters: [{ label: "今日额度", used: 0, limit: 8_000_000, unit: "token" }] }];
  assert.deepEqual(candidatesOf(list, { gateway: "g", agentId: "x" }, new Set()).map((c) => c.name), ["乙"]);
});

// #1929: 换人候选与派活同一判据, 已用超过 85%, 读不出, 总量太小的都不进
test("换人候选: 已用 91%, 额度读不出, 小额度的都不进", () => {
  const big = [{ label: "今日额度", used: 0, limit: 8_000_000, unit: "token" }];
  const list = [
    { gateway: "g", agentId: "a", name: "甲", busy: false, quotaLeft: 9, quotaMeters: big },
    { gateway: "g", agentId: "b", name: "乙", busy: false },
    { gateway: "g", agentId: "c", name: "丙", busy: false, quotaLeft: 100, quotaMeters: [{ label: "今日额度", used: 0, limit: 75_000, unit: "token" }] },
    { gateway: "g", agentId: "d", name: "丁", busy: false, quotaLeft: 60, quotaMeters: big },
  ];
  assert.deepEqual(candidatesOf(list, { gateway: "g", agentId: "x" }, new Set()).map((c) => c.name), ["丁"]);
});
