import assert from "node:assert/strict";
import { test } from "node:test";
import type { CfSqlHour, CfSqlPart } from "@hx-aioa/protocol";
import { type BilledBucket, coverOf } from "../src/ctx/cf-cover";
import { PERSIST_MS, type Saved, SqlMeter } from "../src/sql-meter";
import { memSql } from "./sql";

// #1387 同窗口对账: 覆盖率按计量窗口算, 盲区 (窗口外, 未计量对象, 丢段, 唤醒底噪) 逐项给量

const T0 = Date.parse("2026-12-24T00:00:00Z");
const M = 60_000;
const obj = (id: string, buckets: BilledBucket[]) => ({
  ns: "n",
  cls: "Hub",
  id,
  rowsRead: buckets.reduce((n, b) => n + b.r, 0),
  rowsWritten: buckets.reduce((n, b) => n + b.w, 0),
  duration: 1,
  buckets,
});
const bk = (min: number, r: number, w = 0): BilledBucket => ({ at: T0 + min * M, r, w, d: 0 });
const part = (name: string, since: number, r: number, w: number, extra: Partial<CfSqlPart> = {}): CfSqlPart => ({ name, wakes: 1, rowsRead: r, rowsWritten: w, since, ...extra });
const mainBuckets = [bk(0, 20_000), bk(15, 20_000), bk(30, 5_000, 400), bk(45, 4_000, 400)];
const hour = (at: number, r: number, w: number, wakes = 1): CfSqlHour => ({ at, wakes, rowsRead: r, rowsWritten: w, entries: {}, rows: [] });
// #1394: 账单取数时刻 (减 20 分钟滞后再往前取整点 = 结算点), 有 15 分钟桶
const settle = (min: number) => ({ at: T0 + min * M, billAt: T0 + min * M, granular: true });

test("同窗口覆盖率: 计量起点前的账单算窗口外, 不进分母 (#1387)", () => {
  const c = coverOf({ billed: [{ name: "主 Hub", o: obj("a", mainBuckets), status: "metered" }], parts: [part("主 Hub", T0 + 30 * M + 33_000, 9_000, 800)], hours: [hour(T0, 9_000, 800)], ...settle(80) });
  assert.equal(c.mode, "window");
  assert.equal(c.settledAt, T0 + 60 * M);
  assert.equal(c.read, 1);
  assert.equal(c.write, 1);
  assert.equal(c.billedRead, 9_000);
  assert.deepEqual(c.ledger, { day: { r: 49_000, w: 800 }, outside: { r: 40_000, w: 0 }, incomparable: { r: 0, w: 0 }, comparable: { r: 9_000, w: 800 }, unsettled: { r: 0, w: 0 }, unmetered: { r: 0, w: 0 } });
  assert.deepEqual(c.outside, { r: 40_000, w: 0 });
  assert.deepEqual(c.window, { since: T0 + 30 * M, at: T0 + 80 * M });
});

test("未计量对象: 超上限 / 无账号 / 取失败都列出来, 窗口内账单进分母与 unmetered (#1387)", () => {
  const blind = (id: string) => obj(id, [bk(0, 500), bk(30, 1_000, 100)]);
  const c = coverOf({
    billed: [
      { name: "主 Hub", o: obj("a", mainBuckets), status: "metered" },
      { name: "子号 Hub x", o: blind("b"), status: "capped" },
      { name: "Hub c0ffee", o: blind("c"), status: "no-user" },
      { name: "子号 Hub y", o: blind("d"), status: "failed" },
    ],
    parts: [part("主 Hub", T0 + 30 * M + 33_000, 9_000, 800)],
    hours: [hour(T0, 9_000, 800)],
    ...settle(80),
  });
  assert.deepEqual(c.unmetered, { r: 3_000, w: 300 });
  assert.equal(c.billedRead, 12_000);
  assert.equal(c.read, 9_000 / 12_000);
  assert.equal(c.outside.r, 40_000, "未计量对象起点前的不算窗口外");
  const st = Object.fromEntries(c.objects.map((o) => [o.name, [o.status, o.windowRead]]));
  assert.deepEqual(st, { "主 Hub": ["metered", 9_000], "子号 Hub x": ["capped", 1_000], "Hub c0ffee": ["no-user", 1_000], "子号 Hub y": ["failed", 1_000] });
});

test("回收丢段: 跟丢段重叠的 15 分钟桶记 lost (#1387)", () => {
  const o = obj("a", [bk(60, 100, 10), bk(75, 200, 20), bk(90, 400, 40)]);
  const gaps = [{ from: T0 + 65 * M, to: T0 + 80 * M }];
  const c = coverOf({ billed: [{ name: "主 Hub", o, status: "metered" }], parts: [part("主 Hub", T0, 400, 40, { gaps })], hours: [], ...settle(140) });
  assert.deepEqual(c.lost, { r: 300, w: 30 });
  assert.equal(c.objects[0]?.lostRead, 300);
});

test("唤醒底噪: 每小时账单减计量, 除以唤醒次数 (#1387)", () => {
  const o = obj("a", [bk(0, 500, 50), bk(30, 500, 50), bk(60, 600, 60)]);
  const c = coverOf({ billed: [{ name: "主 Hub", o, status: "metered" }], parts: [part("主 Hub", T0, 1_200, 120)], hours: [hour(T0, 800, 80, 2), hour(T0 + 60 * M, 400, 40, 2)], ...settle(140) });
  assert.deepEqual(c.hourly.map((h) => [h.billedRead, h.meteredRead, h.wakes, h.settled]), [[1_000, 800, 2, true], [600, 400, 2, true]]);
  assert.deepEqual(c.perWake, { r: 100, w: 10 });
});

function fakeStorage() {
  const kv = new Map<string, unknown>();
  const puts: string[] = [];
  const storage = {
    sql: memSql(),
    get: async (k: string) => structuredClone(kv.get(k)),
    put: async (k: string, v: unknown) => (puts.push(k), kv.set(k, structuredClone(v))),
    delete: async (k: string) => kv.delete(k),
    setAlarm: async () => undefined,
    getAlarm: async () => null,
    deleteAlarm: async () => undefined,
  } as unknown as DurableObjectStorage;
  return { storage, kv, puts };
}

const NOW = Date.parse("2026-12-24T03:00:00Z");

test("闹钟计量: setAlarm 记 1 行写, getAlarm / deleteAlarm 只记次数 (#1387)", async () => {
  const { storage } = fakeStorage();
  const m = new SqlMeter();
  const store = m.wrap(storage);
  m.enter("alarm");
  await store.setAlarm(NOW + M);
  await store.getAlarm();
  await store.deleteAlarm();
  await m.leave(NOW);
  const r = await m.report(NOW + 1);
  const row = (stmt: string) => r.rows.find((x) => x.entry === "alarm" && x.stmt === stmt);
  assert.deepEqual([row("alarm.set")?.n, row("alarm.set")?.w], [1, 1]);
  assert.deepEqual([row("alarm.get")?.n, row("alarm.get")?.r, row("alarm.get")?.w], [1, 0, 0]);
  assert.deepEqual([row("alarm.delete")?.n, row("alarm.delete")?.w], [1, 0]);
});

test("byEntry 超 800 条语句后仍准确, otherByEntry 拆得开 其他 那行 (#1387)", async () => {
  const { storage } = fakeStorage();
  const m = new SqlMeter();
  const store = m.wrap(storage);
  for (let i = 0; i < 1_000; i++) {
    m.enter(`GET /e${i % 10}`);
    await store.get(`k${i}`);
    await m.leave(NOW + i);
  }
  const r = await m.report(NOW + 2_000);
  for (let e = 0; e < 10; e++) assert.deepEqual(r.byEntry?.[`GET /e${e}`], { n: 100, r: 100, w: 0, ret: 100 });
  // #1493: 溢出不再并进 "其他 | 其他", 按入口进 rest; otherByEntry 拆出来的就是它
  assert.ok(!r.rows.some((x) => x.entry === "其他" && x.stmt === "其他"));
  const rest = Object.values(r.rest ?? {}).reduce((n, x) => n + x.r, 0);
  assert.ok(rest > 0, "有行溢出进 rest");
  assert.equal(r.otherByEntry?.reduce((n, x) => n + x.r, 0), rest);
});

const yday = (at: number, mark: string): Saved => ({ day: "2026-12-23", since: at - 3_600_000, wakes: 1, entries: { [mark]: 1 }, rows: [], at, putAt: at });

test("旧边缘缓存: 库里有今天的就从库里接, since 不变, 记一段丢段 (#1387)", async () => {
  const { storage, kv } = fakeStorage();
  const S = Date.parse("2026-12-24T00:05:00Z");
  const A = Date.parse("2026-12-24T02:00:00Z");
  kv.set("sql_meter", { day: "2026-12-24", since: S, wakes: 3, entries: { "GET /x": 3 }, rows: [], at: A, putAt: A } satisfies Saved);
  kv.set("sql_meter_prev", yday(Date.parse("2026-12-23T23:59:00Z"), "好的"));
  const edge = { get: async () => yday(Date.parse("2026-12-23T20:00:00Z"), "旧的"), put: async () => undefined };
  const m = new SqlMeter(PERSIST_MS, edge);
  m.wrap(storage);
  const r = await m.report(NOW);
  assert.equal(r.since, S);
  assert.equal(r.entries["GET /x"], 3);
  assert.equal(r.restores?.store, 1);
  assert.deepEqual(r.gaps, [{ from: A, to: NOW }]);
  assert.deepEqual((kv.get("sql_meter_prev") as Saved).entries, { 好的: 1 });
});

test("换天写前一天: 库里同一天的更新就不让旧边缘缓存顶掉 (#1387)", async () => {
  const { storage, kv } = fakeStorage();
  kv.set("sql_meter_prev", yday(Date.parse("2026-12-23T23:59:00Z"), "好的"));
  const edge = { get: async () => yday(Date.parse("2026-12-23T20:00:00Z"), "旧的"), put: async () => undefined };
  const m = new SqlMeter(PERSIST_MS, edge);
  m.wrap(storage);
  const r = await m.report(NOW);
  assert.equal(r.day, "2026-12-24");
  assert.equal(r.restores?.fresh, 1);
  assert.deepEqual((kv.get("sql_meter_prev") as Saved).entries, { 好的: 1 });
});

test("计量自己的落库记在 meter 入口下 (#1387)", async () => {
  const { storage } = fakeStorage();
  const m = new SqlMeter();
  m.wrap(storage);
  m.enter("GET /a");
  await m.persist(NOW);
  const r = await m.report(NOW + 1);
  const put = r.rows.find((x) => x.entry === "meter" && x.stmt === "kv.put sql_meter");
  assert.ok((put?.w ?? 0) > 0);
  assert.ok((r.byEntry?.meter?.w ?? 0) > 0);
});
