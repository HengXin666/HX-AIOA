import assert from "node:assert/strict";
import { test } from "node:test";
import { roundText } from "../src/ctx-idle.mjs";

test("#1853 ctx idle 送达簿写出没送出的原因", () => {
  const r = { at: 0, by: "cron", force: false, items: 2, sent: [{ room: "r2", seq: 7, to: ["NeKo-PM"], keys: ["idle:2:a"] }], skipped: [{ key: "idle:1:a", room: "r1", topic: 1, why: "failed", err: "群消息写入失败" }] };
  const t = roundText(r);
  assert.match(t, /送 群 r2 #7 @ NeKo-PM \| idle:2:a/);
  assert.match(t, /跳 群 r1 议题 #1 \| 没送出 \(群消息写入失败\) \| idle:1:a/);
});
