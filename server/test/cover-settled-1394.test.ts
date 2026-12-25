import assert from "node:assert/strict";
import { test } from "node:test";
import type { CfSqlHour, CfSqlPart } from "@hx-aioa/protocol";
import { type BilledObject, coverOf, type Group, LAG_MS, objectsOf, validBilled } from "../src/ctx/cf-cover";

// #1394 同窗口对账要可信: 账单和计量切在同一个已结算整点, 起点前的账单单列, 账单没有 15 分钟桶时只报全天口径

const at = (iso: string) => Date.parse(iso);
const MAIN_ID = "a1".repeat(32);
const WATCH_ID = "b2".repeat(32);
const NSS = [
  { id: "nsHub", script: "hx-aioa", class: "Hub" },
  { id: "nsWatch", script: "hx-aioa", class: "HxoaWatcher" },
  { id: "nsOther", script: "other-worker", class: "Foo" },
];
const DAY = at("2026-12-25T00:00:00Z");
// CF GraphQL durableObjectsPeriodicGroups 的原始形状 (文档字段), 行不按时间排
const g = (ns: string, objectId: string, t: string | undefined, rowsRead: number, rowsWritten: number): Group => ({
  sum: { duration: 0.5, rowsRead, rowsWritten },
  dimensions: { namespaceId: ns, objectId, ...(t === undefined ? {} : { datetimeFifteenMinutes: t }) },
});
const RAW = {
  viewer: {
    accounts: [
      {
        durableObjectsPeriodicGroups: [
          g("nsHub", MAIN_ID, "2026-12-25T01:15:00Z", 9_000, 400),
          g("nsWatch", WATCH_ID, "2026-12-25T00:30:00Z", 300, 30),
          g("nsHub", MAIN_ID, "2026-12-25T00:00:00Z", 60_000, 2_000),
          g("nsOther", "c3".repeat(32), "2026-12-25T00:30:00Z", 77_777, 777),
          g("nsHub", MAIN_ID, "2026-12-25T00:45:00Z", 2_000, 100),
          g("nsWatch", WATCH_ID, "2026-12-25T00:15:00Z", 3_000, 100),
          g("nsHub", MAIN_ID, "2026-12-25T01:00:00Z", 12_000, 500),
          g("nsWatch", WATCH_ID, "2026-12-25T00:00:00Z", 5_000, 300),
          g("nsHub", MAIN_ID, "2026-12-25T00:15:00Z", 40_000, 1_000),
          g("nsWatch", WATCH_ID, "2026-12-25T00:45:00Z", 200, 20),
          g("nsHub", MAIN_ID, "2026-12-25T00:30:00Z", 3_000, 200),
          // HxoaWatcher 01:00 / 01:15 两桶还没进分析数据 (滞后)
        ],
      },
    ],
  },
};
const groups = RAW.viewer.accounts[0]!.durableObjectsPeriodicGroups;
const hour = (iso: string, r: number, w: number, wakes: number): CfSqlHour => ({ at: at(iso), wakes, rowsRead: r, rowsWritten: w, entries: {}, rows: [] });
const part = (name: string, since: string, r: number, w: number, wakes: number): CfSqlPart => ({ name, wakes, rowsRead: r, rowsWritten: w, since: at(since) });
const SINCE = "2026-12-25T00:30:33Z";
const PARTS = [part("主 Hub", SINCE, 25_000, 1_200, 80), part("HxoaWatcher", "2026-12-25T00:31:00Z", 1_621, 156, 2)];
// 合并后的计量小时桶; 前一天 23 点那桶是跨天带过来的, 不能算进来
const HOURS = [hour("2026-12-24T23:00:00Z", 99_999, 9_999, 40), hour("2026-12-25T00:00:00Z", 5_362, 300, 30), hour("2026-12-25T01:00:00Z", 21_259, 1_056, 52)];
const named = (objects: BilledObject[]) => objects.map((o) => ({ name: o.id === MAIN_ID ? "主 Hub" : "HxoaWatcher", o, status: "metered" as const }));

test("原始 GraphQL 分组: 只留本 Worker 的对象, 桶按时间排, 有 15 分钟时间就 granular (#1394)", () => {
  const { objects, granular } = objectsOf(groups, MAIN_ID, NSS, DAY);
  assert.equal(granular, true);
  assert.deepEqual(objects.map((o) => [o.id, o.cls, o.rowsRead, o.buckets?.length]).sort(), [[MAIN_ID, "Hub", 126_000, 6], [WATCH_ID, "HxoaWatcher", 8_500, 4]].sort());
  const main = objects.find((o) => o.id === MAIN_ID)!;
  assert.deepEqual(main.buckets?.map((b) => new Date(b.at).toISOString().slice(11, 16)), ["00:00", "00:15", "00:30", "00:45", "01:00", "01:15"]);
  assert.equal(validBilled({ v: 2, fetchedAt: 1, granular, objects }), true);
});

test("账单滞后: 分子分母都切在 (取数时刻 - 滞后) 往前的整点, 之后的单列未结算, 起点前的列窗口外 (#1394)", () => {
  const { objects, granular } = objectsOf(groups, MAIN_ID, NSS, DAY);
  const billAt = at("2026-12-25T01:31:00Z");
  assert.equal(LAG_MS, 20 * 60_000);
  const c = coverOf({ billed: named(objects), parts: PARTS, hours: HOURS, at: at("2026-12-25T01:38:42Z"), billAt, granular, dayEnd: DAY + 86_400_000 });
  assert.equal(c.mode, "window");
  assert.equal(c.reason, undefined);
  assert.equal(c.billAt, billAt);
  assert.equal(c.settledAt, at("2026-12-25T01:00:00Z"));
  assert.equal(c.billedRead, 5_500);
  assert.equal(c.billedWritten, 350);
  assert.ok(Math.abs(c.read - 5_362 / 5_500) < 1e-9, `read ${c.read}`);
  assert.ok(Math.abs(c.write - 300 / 350) < 1e-9);
  assert.deepEqual(c.outside, { r: 108_000, w: 3_400 });
  assert.deepEqual(c.unsettled, { meterRead: 21_259, meterWritten: 1_056, billRead: 21_000, billWritten: 900 });
  assert.deepEqual(c.hourly.map((h) => [new Date(h.at).toISOString().slice(11, 16), h.settled, h.billedRead, h.meteredRead]), [["00:00", true, 5_500, 5_362], ["01:00", false, 21_000, 21_259]]);
  assert.equal(c.perWake, undefined, "只有一个已结算小时, 不反推底噪");
  assert.deepEqual(c.ledger, { day: { r: 134_500, w: 4_650 }, outside: { r: 108_000, w: 3_400 }, incomparable: { r: 0, w: 0 }, comparable: { r: 5_500, w: 350 }, unsettled: { r: 21_000, w: 900 }, unmetered: { r: 0, w: 0 } });
});

test("线上旧缓存形状 (对象没有 buckets): 老算法把全天账单当窗口, 新代码不报覆盖率, 只给全天账单 (#1394, #1399)", () => {
  const stale: BilledObject[] = [
    { ns: "nsHub", cls: "Hub", id: MAIN_ID, rowsRead: 120_000, rowsWritten: 4_000, duration: 30 },
    { ns: "nsWatch", cls: "HxoaWatcher", id: WATCH_ID, rowsRead: 15_958, rowsWritten: 829, duration: 3 },
  ];
  const billR = stale.reduce((n, o) => n + o.rowsRead, 0);
  const billW = stale.reduce((n, o) => n + o.rowsWritten, 0);
  assert.deepEqual([billR, billW], [135_958, 4_829]);
  const mr = PARTS.reduce((n, p) => n + p.rowsRead, 0);
  const mw = PARTS.reduce((n, p) => n + p.rowsWritten, 0);
  assert.deepEqual([mr, mw, PARTS.reduce((n, p) => n + p.wakes, 0)], [26_621, 1_356, 82]);
  // 线上报出的 "同窗口" 其实是全天账单
  assert.equal(((mr / billR) * 100).toFixed(1), "19.6");
  assert.equal(((mw / billW) * 100).toFixed(1), "28.1");
  for (const granular of [false, true]) {
    const c = coverOf({ billed: named(stale), parts: PARTS, hours: HOURS, at: at("2026-12-25T01:38:42Z"), billAt: at("2026-12-25T01:31:00Z"), granular, dayEnd: DAY + 86_400_000 });
    assert.equal(c.mode, "day", `granular=${granular}`);
    assert.match(c.reason ?? "", /15 分钟桶/);
    assert.deepEqual([c.read, c.write], [0, 0]);
    assert.deepEqual(c.ledger, { day: { r: billR, w: billW } });
    assert.deepEqual([c.outside, c.unmetered, c.lost, c.hourly], [{ r: 0, w: 0 }, { r: 0, w: 0 }, { r: 0, w: 0 }, []]);
  }
  // 缓存校验: 老数组, 没版本, 说有桶却没 buckets 的都不要
  assert.equal(validBilled(stale), false);
  assert.equal(validBilled({ objects: stale }), false);
  assert.equal(validBilled({ v: 2, fetchedAt: 1, granular: true, objects: stale }), false);
  assert.equal(validBilled({ v: 2, fetchedAt: 1, granular: false, objects: stale }), true);
  assert.equal(validBilled(null), false);
});

test("某组时间解析不出或没给 15 分钟维度: granular=false, 不拿日起点顶替, 不报覆盖率 (#1394)", () => {
  for (const t of ["not-a-time", undefined]) {
    const bad = [...groups, g("nsHub", MAIN_ID, t, 1_000, 10)];
    const { objects, granular } = objectsOf(bad, MAIN_ID, NSS, DAY);
    assert.equal(granular, false);
    assert.ok(objects.every((o) => o.buckets === undefined));
    assert.equal(objects.find((o) => o.id === MAIN_ID)?.rowsRead, 127_000);
    const c = coverOf({ billed: named(objects), parts: PARTS, hours: HOURS, at: at("2026-12-25T01:38:42Z"), billAt: at("2026-12-25T01:31:00Z"), granular, dayEnd: DAY + 86_400_000 });
    assert.equal(c.mode, "day");
    assert.notEqual(c.mode, "window");
  }
});

test("计量起点还没过一个已结算整点: mode pending, 不报覆盖率, 仍给窗口外与未结算 (#1394)", () => {
  const { objects, granular } = objectsOf(groups, MAIN_ID, NSS, DAY);
  const parts = [part("主 Hub", "2026-12-25T01:10:00Z", 2_000, 90, 5)];
  const c = coverOf({ billed: named(objects).filter((x) => x.name === "主 Hub"), parts, hours: [hour("2026-12-25T01:00:00Z", 2_000, 90, 5)], at: at("2026-12-25T01:38:42Z"), billAt: at("2026-12-25T01:31:00Z"), granular, dayEnd: DAY + 86_400_000 });
  assert.equal(c.mode, "pending");
  assert.match(c.reason ?? "", /还没有已结算的整点 \(计量 2026-12-25 01:00 UTC 起, 账单截至 2026-12-25 01:31 UTC\)/);
  assert.deepEqual([c.read, c.write], [0, 0]);
  assert.deepEqual(c.outside, { r: 105_000, w: 3_300 });
  assert.deepEqual(c.unsettled, { meterRead: 2_000, meterWritten: 90, billRead: 21_000, billWritten: 900 });
  assert.ok(c.hourly.every((h) => !h.settled));
});

test("前一天: 整天已结算, 分子为当天可比小时的计量, 起点前的账单列窗口外 (#1394)", () => {
  const D = at("2026-12-24T00:00:00Z");
  const end = D + 86_400_000;
  const buckets = Array.from({ length: 96 }, (_, i) => ({ at: D + i * 15 * 60_000, r: 100, w: 10, d: 0 }));
  const o: BilledObject = { ns: "nsHub", cls: "Hub", id: MAIN_ID, rowsRead: 9_600, rowsWritten: 960, duration: 1, buckets };
  const parts = [part("主 Hub", "2026-12-24T00:30:33Z", 9_000, 900, 10)];
  const hours = [hour("2026-12-24T00:00:00Z", 4_500, 450, 3), hour("2026-12-24T12:00:00Z", 4_500, 450, 3)];
  const c = coverOf({ billed: [{ name: "主 Hub", o, status: "metered" }], parts, hours, at: end, billAt: at("2026-12-25T01:31:00Z"), granular: true, prev: true, dayEnd: end });
  assert.equal(c.mode, "window");
  assert.equal(c.settledAt, end);
  assert.equal(c.billedRead, 9_400);
  assert.ok(Math.abs(c.read - 9_000 / 9_400) < 1e-9);
  assert.deepEqual(c.outside, { r: 200, w: 20 });
  assert.deepEqual(c.unsettled, { meterRead: 0, meterWritten: 0, billRead: 0, billWritten: 0 });
  assert.ok(c.hourly.length === 24 && c.hourly.every((h) => h.settled));
  assert.ok(c.perWake, "两个有唤醒的已结算小时, 给底噪");
});
