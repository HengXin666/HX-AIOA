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

test("换人候选: 标了 quotaOut 的不进 (哪怕读数还剩)", () => {
  const list = [{ gateway: "g", agentId: "a", name: "甲", busy: false, quotaLeft: 90, quotaOut: true }, { gateway: "g", agentId: "b", name: "乙", busy: false, quotaLeft: 30 }];
  assert.deepEqual(candidatesOf(list, { gateway: "g", agentId: "x" }, new Set()).map((c) => c.name), ["乙"]);
});
