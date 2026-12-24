import assert from "node:assert/strict";
import { test } from "node:test";
import { backoffMs, RETRY_MAX_MS } from "../src/retry.mjs";

test("重连退避 (#1166): 1, 2, 4 … 30 秒封顶, 抖动在 0–50% 之间", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 9].map((n) => backoffMs(n, () => 0)), [1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
  assert.equal(backoffMs(1, () => 1), 1500);
  assert.equal(backoffMs(9, () => 1), RETRY_MAX_MS * 1.5);
  assert.equal(backoffMs(0, () => 0), 1000);
  for (let i = 0; i < 200; i++) {
    const d = backoffMs(3);
    assert.ok(d >= 4000 && d <= 6000, String(d));
  }
});
