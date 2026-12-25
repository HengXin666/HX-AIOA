import assert from "node:assert/strict";
import { test } from "node:test";
import type { CfRW, CfSqlHour, CfSqlReport, CfSqlRow } from "@hx-aioa/protocol";
import { type BilledObject, coverOf, mergeReports } from "../src/ctx/cf-cover";

// #1399 覆盖率只比修后可比的已结算小时: 修前 (#1397 前计量有回退丢数) 的小时单列, 全天账单逐项进账本, 逐小时按实例拆

const H = 3_600_000;
const M = 60_000;
const T0 = Date.UTC(2026, 11, 25);
const DAY_END = T0 + 24 * H;
// fixed: 修后的行带 ret; 修前的不带
const row = (entry: string, r: number, w: number, fixed: boolean): CfSqlRow => ({ entry, stmt: "s", n: 1, r, w, ...(fixed ? { ret: r } : {}) });
const hour = (i: number, r: number, w: number, wakes: number, fixed: boolean, entry = "alarm"): CfSqlHour => ({ at: T0 + i * H, wakes, rowsRead: r, rowsWritten: w, entries: {}, rows: [row(entry, r, w, fixed)] });
const obj = (id: string, bs: [number, number, number][]): BilledObject => ({
  ns: "nsHub", cls: "Hub", id, duration: 1,
  rowsRead: bs.reduce((n, b) => n + b[1], 0), rowsWritten: bs.reduce((n, b) => n + b[2], 0),
  buckets: bs.map(([min, r, w]) => ({ at: T0 + min * M, r, w, d: 0.1 })),
});
// 结算到 settledHour 整点: 取数时刻 = 整点 + 20 分钟滞后余量
const settle = (settledHour: number) => ({ billAt: T0 + settledHour * H + 20 * M, at: T0 + settledHour * H + 30 * M, granular: true, dayEnd: DAY_END });
const sum = (xs: CfRW[]) => xs.reduce((n, x) => ({ r: n.r + x.r, w: n.w + x.w }), { r: 0, w: 0 });

const MAIN = obj("a1", [[0, 1_000, 100], [60, 1_200, 120], [120, 1_000, 100], [180, 800, 80], [240, 300, 30]]);
const HOURS = [hour(0, 500, 50, 2, false), hour(1, 600, 60, 2, false), hour(2, 900, 90, 2, true), hour(3, 700, 70, 2, true), hour(4, 200, 20, 1, true)];
const PARTS = [{ name: "主 Hub", wakes: 9, rowsRead: 2_900, rowsWritten: 290, since: T0 }];
const main = [{ name: "主 Hub", o: MAIN, status: "metered" as const }];

test("前两小时修前 (行不带 ret): 覆盖率, 解释, 底噪只用后两小时, 修前单列不可比 (#1399)", () => {
  const c = coverOf({ billed: main, parts: PARTS, hours: HOURS, ...settle(4) });
  assert.equal(c.mode, "window");
  assert.equal(c.comparableFrom, T0 + 2 * H);
  assert.equal(c.read, 1_600 / 1_800);
  assert.equal(c.write, 160 / 180);
  assert.deepEqual([c.billedRead, c.billedWritten], [1_800, 180]);
  assert.deepEqual(c.incomparable, { billed: { r: 2_200, w: 220 }, metered: { r: 1_100, w: 110 }, from: T0, to: T0 + 2 * H });
  assert.deepEqual(c.perWake, { r: 50, w: 5 });
  assert.deepEqual(c.explain?.hours.map((h) => h.at), [T0 + 2 * H, T0 + 3 * H]);
  assert.deepEqual(c.explain?.metered, { r: 1_600, w: 160 });
  assert.deepEqual(c.hourly.map((h) => [h.at, h.comparable, h.settled]), [[T0, false, true], [T0 + H, false, true], [T0 + 2 * H, true, true], [T0 + 3 * H, true, true], [T0 + 4 * H, true, false]]);
  assert.deepEqual(c.unsettled, { meterRead: 200, meterWritten: 20, billRead: 300, billWritten: 30 });
});

test("已结算的都是修前小时: pending, 说明是修前, 不编覆盖率, 仍给不可比段 (#1399)", () => {
  const c = coverOf({ billed: main, parts: PARTS, hours: HOURS.slice(0, 2), ...settle(2) });
  assert.equal(c.mode, "pending");
  assert.match(c.reason ?? "", /修前/);
  assert.deepEqual([c.read, c.write, c.billedRead], [0, 0, 0]);
  assert.equal(c.explain, undefined);
  assert.deepEqual(c.incomparable, { billed: { r: 2_200, w: 220 }, metered: { r: 1_100, w: 110 }, from: T0, to: T0 + 2 * H });
});

test("全天账本: 窗口外 + 修前不可比 + 可比已结算 + 未结算 + 未计量对象 = 全天账单 (#1399)", () => {
  // 主 Hub 00:30 起计量; 00 点修前, 01 点可比, 结算到 02:00, 03:00 的桶还在 at 之后
  const mainO = obj("a1", [[0, 1_000, 10], [15, 2_000, 20], [30, 300, 3], [45, 400, 4], [60, 500, 5], [105, 600, 6], [120, 700, 7], [180, 800, 8]]);
  // 未计量对象: 计量起点前, 可比小时内, 结算点之后各一桶
  const blind = obj("c3", [[0, 50, 1], [60, 60, 2], [135, 70, 3]]);
  const billed = [{ name: "主 Hub", o: mainO, status: "metered" as const }, { name: "子号 Hub y", o: blind, status: "capped" as const }];
  const c = coverOf({ billed, parts: [{ ...PARTS[0]!, since: T0 + 30 * M }], hours: [hour(0, 600, 6, 3, false), hour(1, 1_000, 10, 3, true)], ...settle(2) });
  assert.equal(c.mode, "window");
  const l = c.ledger;
  assert.ok("outside" in l);
  assert.deepEqual(l.day, { r: 6_480, w: 69 });
  assert.deepEqual(l.day, { r: mainO.rowsRead + blind.rowsRead, w: mainO.rowsWritten + blind.rowsWritten });
  assert.deepEqual(sum([l.outside, l.incomparable, l.comparable, l.unsettled, l.unmetered]), l.day);
  assert.deepEqual([l.outside, l.incomparable, l.comparable, l.unsettled, l.unmetered], [{ r: 3_000, w: 30 }, { r: 700, w: 7 }, { r: 1_100, w: 11 }, { r: 1_500, w: 15 }, { r: 180, w: 6 }]);
  // 覆盖率分母 = 可比已结算的已计量对象账单 + 未计量对象在这些小时的账单
  assert.deepEqual(c.unmetered, { r: 60, w: 2 });
  assert.equal(c.billedRead, 1_160);
  assert.equal(c.read, 1_000 / 1_160);
});

const rep = (since: number, hours: CfSqlHour[]): CfSqlReport => {
  const r = hours.reduce((n, h) => n + h.rowsRead, 0);
  const w = hours.reduce((n, h) => n + h.rowsWritten, 0);
  return { day: "d", since, at: T0 + 2 * H, wakes: hours.reduce((n, h) => n + h.wakes, 0), entries: {}, rowsRead: r, rowsWritten: w, rows: hours.flatMap((h) => h.rows), hours };
};

test("逐小时按实例拆: 子号 Hub 行带 [实例] 前缀, 各实例相加等于该小时合计, 解释给出各实例残差 (#1399)", () => {
  const sql = mergeReports(rep(T0, [hour(0, 800, 80, 2, true), hour(1, 800, 80, 2, true)]), [
    { name: "子号 Hub x", rep: rep(T0, [hour(0, 300, 30, 1, true, "init"), hour(1, 300, 30, 1, true, "init")]) },
    { name: "HxoaWatcher", rep: rep(T0, []) },
  ]);
  const billed = [
    { name: "主 Hub", o: obj("a1", [[0, 900, 90], [60, 900, 90]]), status: "metered" as const },
    { name: "子号 Hub x", o: obj("b2", [[0, 500, 50], [60, 500, 50]]), status: "metered" as const },
    { name: "HxoaWatcher", o: obj("w9", [[0, 100, 10]]), status: "metered" as const },
  ];
  const c = coverOf({ billed, parts: sql.parts ?? [], hours: sql.hours ?? [], ...settle(2) });
  for (const h of c.hourly) {
    assert.deepEqual(sum(h.parts.map((p) => p.billed)), { r: h.billedRead, w: h.billedWritten });
    assert.deepEqual(sum(h.parts.map((p) => p.metered)), { r: h.meteredRead, w: h.meteredWritten });
  }
  assert.deepEqual(c.hourly[0]?.parts, [
    { name: "主 Hub", billed: { r: 900, w: 90 }, metered: { r: 800, w: 80 } },
    { name: "子号 Hub x", billed: { r: 500, w: 50 }, metered: { r: 300, w: 30 } },
    { name: "HxoaWatcher", billed: { r: 100, w: 10 }, metered: { r: 0, w: 0 } },
  ]);
  // 01 点 HxoaWatcher 没量, 不列
  assert.deepEqual(c.hourly[1]?.parts.map((p) => p.name), ["主 Hub", "子号 Hub x"]);
  assert.deepEqual(c.explain?.parts, [
    { name: "主 Hub", billed: { r: 1_800, w: 180 }, metered: { r: 1_600, w: 160 } },
    { name: "子号 Hub x", billed: { r: 1_000, w: 100 }, metered: { r: 600, w: 60 } },
    { name: "HxoaWatcher", billed: { r: 100, w: 10 }, metered: { r: 0, w: 0 } },
  ]);
  assert.deepEqual(c.explain?.hours[0]?.parts, c.hourly[0]?.parts);
});
