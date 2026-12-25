import assert from "node:assert/strict";
import { test } from "node:test";
import type { CfSqlHour, CfSqlRow } from "@hx-aioa/protocol";
import { type BilledObject, coverOf } from "../src/ctx/cf-cover";

// #1396 对账要能解释账单: 计量 + 唤醒底噪估算 (留一法, 单列) + 剩余盲区, 逐小时给大头入口

const H = 3_600_000;
const T0 = Date.parse("Fri 2026-12-25 12:00 AM UTC (UTC+00:00)");
// #1399: 修后的行都带 ret, 这里的小时全是可比的
const row = (entry: string, stmt: string, r: number, w: number): CfSqlRow => ({ entry, stmt, n: 1, r, w, ret: r });
const hour = (i: number, r: number, w: number, wakes: number, rows: CfSqlRow[] = []): CfSqlHour => ({ at: T0 + i * H, wakes, rowsRead: r, rowsWritten: w, entries: {}, rows });
const obj = (id: string, bs: [number, number, number][]): BilledObject => ({
  ns: "nsHub", cls: "Hub", id, duration: 1,
  rowsRead: bs.reduce((n, b) => n + b[1], 0), rowsWritten: bs.reduce((n, b) => n + b[2], 0),
  buckets: bs.map(([i, r, w]) => ({ at: T0 + i * H, r, w, d: 0.1 })),
});
const MAIN = obj("a1", [[0, 1_000, 100], [1, 1_500, 150], [2, 900, 60], [3, 700, 50]]);
const SUB = obj("c3", [[1, 500, 40]]);
const H1_ROWS = [row("alarm", "a", 600, 100), row("alarm", "b", 300, 0), row("init", "c", 150, 20), row("ws x", "d", 50, 0), row("GET /", "e", 0, 0)];
const HOURS = [hour(0, 800, 80, 2), hour(1, 1_100, 120, 4, H1_ROWS), hour(2, 900, 60, 0), hour(3, 400, 45, 3)];
const PARTS = [{ name: "主 Hub", wakes: 9, rowsRead: 3_200, rowsWritten: 305, since: T0 }];
const billed = [{ name: "主 Hub", o: MAIN, status: "metered" as const }, { name: "子号 Hub x", o: SUB, status: "capped" as const }];
// 账单取数 05:00, 结算到 04:00: 0 到 3 点 4 个小时已结算
const run = (at: number, granular = true) => coverOf({ billed, parts: PARTS, hours: HOURS, at, billAt: at, granular });

test("留一法估唤醒底噪: 每小时用其他小时的残差率, 封顶到本小时残差 (#1396)", () => {
  const c = run(T0 + 5 * H);
  assert.equal(c.mode, "window");
  const x = c.explain!;
  assert.deepEqual(x.hours.map((h) => h.estimate), [{ r: 200, w: 10 }, { r: 400, w: 20 }, { r: 0, w: 0 }, { r: 300, w: 5 }]);
  assert.deepEqual(x.hours.map((h) => h.blind), [{ r: 0, w: 10 }, { r: 0, w: 10 }, { r: 0, w: 0 }, { r: 0, w: 0 }]);
  assert.deepEqual(x.estimate, { r: 900, w: 35 });
  assert.deepEqual(x.metered, { r: 3_200, w: 305 });
  // 总账单含未计量对象, 盲区里列出它的量
  assert.deepEqual(x.billed, { r: c.billedRead, w: c.billedWritten });
  assert.deepEqual(x.billed, { r: 4_600, w: 400 });
  assert.deepEqual(x.unmetered, { r: 500, w: 40 });
  assert.deepEqual(x.blind, { r: 500, w: 60 });
  assert.equal(x.read, 4_100 / 4_600);
  assert.equal(x.write, 340 / 400);
  assert.match(x.basis, /留一法.*其他 2 个已结算小时/);
  // 覆盖率口径不变: 只算计量
  assert.equal(c.read, 3_200 / 4_600);
});

test("每小时大头: 计量行按入口合计取前 3 (#1396)", () => {
  const h1 = run(T0 + 5 * H).explain!.hours[1]!;
  assert.deepEqual(h1.top, [{ entry: "alarm", r: 900, w: 100 }, { entry: "init", r: 150, w: 20 }, { entry: "ws x", r: 50, w: 0 }]);
  assert.deepEqual(h1.billed, { r: 1_500, w: 150 });
  assert.deepEqual(h1.metered, { r: 1_100, w: 120 });
});

test("有唤醒的已结算小时不够: 不估, 残差全列盲区 (#1396)", () => {
  // 结算到 02:00, 只有 0, 1 点
  const x = run(T0 + 3 * H).explain!;
  assert.equal(x.hours.length, 2);
  assert.deepEqual(x.estimate, { r: 0, w: 0 });
  assert.deepEqual(x.hours.map((h) => h.blind), [{ r: 200, w: 20 }, { r: 400, w: 30 }]);
  assert.match(x.basis, /不估/);
});

test("day 与 pending 不给解释 (#1396)", () => {
  assert.equal(run(T0 + 5 * H, false).mode, "day");
  assert.equal(run(T0 + 5 * H, false).explain, undefined);
  const p = run(T0 + 30 * 60_000);
  assert.equal(p.mode, "pending");
  assert.equal(p.explain, undefined);
});
