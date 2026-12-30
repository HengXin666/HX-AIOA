import assert from "node:assert/strict";
import { test } from "node:test";
import { roundText } from "../src/ctx-idle.mjs";

test("#1853 ctx idle 送达簿写出没送出的原因", () => {
  const r = { at: 0, by: "cron", force: false, items: 2, sent: [{ room: "r2", seq: 7, to: ["NeKo-PM"], keys: ["idle:2:a"] }], skipped: [{ key: "idle:1:a", room: "r1", topic: 1, why: "failed", err: "群消息写入失败" }] };
  const t = roundText(r);
  assert.match(t, /送 群 r2 #7 @ NeKo-PM \| idle:2:a/);
  assert.match(t, /跳 群 r1 议题 #1 \| 没送出 \(群消息写入失败\) \| idle:1:a/);
});

test("#2424 ctx idle 写出推进器这一轮 (影子本来会派给谁, 急停拦下) 与停滞候选", () => {
  const r = { at: 0, by: "cron", force: false, items: 0, sent: [], skipped: [], advance: { mode: "shadow", advanced: [{ id: "b", title: "活B", room: "r1", to: "人a1", outcome: "would" }, { id: "c", title: "活C", room: "r1", outcome: "paused", err: "已暂停, 未投递" }], stall: [{ who: "NeKo", same: 3, stalled: false }] } };
  const t = roundText(r);
  assert.match(t, /推进器 \(影子\):/);
  assert.match(t, /本来会派 「活B」 → 人a1/);
  assert.match(t, /急停拦下 「活C」 \(已暂停, 未投递\)/);
  assert.match(t, /停滞候选 NeKo: 指纹连续 3 次不变/);
});
