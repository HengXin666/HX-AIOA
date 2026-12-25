import assert from "node:assert/strict";
import { test } from "node:test";
import type { CfSqlHour } from "@hx-aioa/protocol";
import { type BilledObject, coverOf } from "../src/ctx/cf-cover";

// #1399 回放 2026-12-25 12:26 (UTC+8) 线上一次 ctx cf 的数: 改前 readAll 21.3%, 同窗口 28.7%, 解释率 40.9% 都混了修前小时;
// 改后覆盖率只比修后唯一一个已结算整点 03:00 UTC, 修前 00–03 UTC 单列, 全天账本相加等于全天账单

const H = 3_600_000;
const T0 = Date.UTC(2026, 11, 25);
// 每小时: [UTC 小时, 账单读, 账单写, 计量读, 计量写, 唤醒, 修后 (行带 ret)]
const DATA: [number, number, number, number, number, number, boolean][] = [
  [0, 32_043, 1_497, 10_429, 942, 27, false],
  [1, 57_782, 1_540, 2_139, 138, 61, false],
  [2, 10_931, 243, 9_385, 196, 143, false],
  [3, 13_591, 157, 10_859, 96, 144, true],
  [4, 11_698, 245, 10_335, 212, 58, true],
];
const OUTSIDE = { r: 76_977, w: 2_204 };
const since = T0 + 30 * 60_000 + 33_000;
const hours: CfSqlHour[] = DATA.map(([i, , , r, w, wakes, fixed]) => ({ at: T0 + i * H, wakes, rowsRead: r, rowsWritten: w, entries: {}, rows: [{ entry: "init", stmt: "s", n: 1, r, w, ...(fixed ? { ret: r } : {}) }] }));
// 00 点的账单只从计量起点所在 15 分钟桶 (00:30) 起; 之前的整段是窗口外
const buckets = [{ at: T0, r: OUTSIDE.r, w: OUTSIDE.w, d: 0 }, ...DATA.map(([i, r, w]) => ({ at: T0 + i * H + (i === 0 ? 30 * 60_000 : 0), r, w, d: 0 }))];
const o: BilledObject = { ns: "n", cls: "Hub", id: "a1", duration: 0, rowsRead: buckets.reduce((n, b) => n + b.r, 0), rowsWritten: buckets.reduce((n, b) => n + b.w, 0), buckets };
const at = T0 + 4 * H + 26 * 60_000 + 52_000;

test("回放 12-25 12:26: 修前 00–03 UTC 不可比单列, 覆盖率只比 03:00 一小时, 账本闭合到全天 203,022 / 5,886 (#1399)", () => {
  const c = coverOf({ billed: [{ name: "主 Hub", o, status: "metered" }], parts: [{ name: "主 Hub", wakes: 433, rowsRead: 43_146, rowsWritten: 1_584, since }], hours, at, billAt: at + 1_567, granular: true, dayEnd: T0 + 24 * H });
  assert.equal(c.mode, "window");
  assert.equal(c.settledAt, T0 + 4 * H);
  assert.equal(c.comparableFrom, T0 + 3 * H);
  assert.deepEqual([c.billedRead, c.billedWritten], [13_591, 157]);
  assert.equal(c.read.toFixed(3), "0.799");
  assert.equal(c.write.toFixed(3), "0.611");
  assert.deepEqual(c.incomparable, { billed: { r: 100_756, w: 3_280 }, metered: { r: 21_953, w: 1_276 }, from: T0, to: T0 + 3 * H });
  assert.deepEqual(c.ledger, { day: { r: 203_022, w: 5_886 }, outside: OUTSIDE, incomparable: { r: 100_756, w: 3_280 }, comparable: { r: 13_591, w: 157 }, unsettled: { r: 11_698, w: 245 }, unmetered: { r: 0, w: 0 } });
  // 可比已结算只有一个小时: 不反推底噪, 留一法不估, 残差全是盲区
  assert.equal(c.perWake, undefined);
  assert.deepEqual(c.explain?.estimate, { r: 0, w: 0 });
  assert.deepEqual(c.explain?.blind, { r: 2_732, w: 61 });
});
