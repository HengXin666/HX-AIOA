import assert from "node:assert/strict";
import { test } from "node:test";
import { PERSIST_MS, type Saved, SqlMeter } from "../src/sql-meter";
import { memSql } from "./sql";

// #1396 冷唤醒不丢数不回退: 并发入口共用一次加载, 边缘写按序落地, 边缘副本比库旧 (时间或进度) 时从库接

const NOW = Date.parse("Fri 2026-12-25 1:00 AM UTC (UTC+00:00)");
const DAY = "2026-12-25";
const M = 60_000;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
function storage(kv = new Map<string, unknown>(), sql: SqlStorage = memSql()) {
  return { kv, s: { sql, get: async (k: string) => structuredClone(kv.get(k)), put: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async () => true, setAlarm: async () => undefined, getAlarm: async () => null, deleteAlarm: async () => undefined } as unknown as DurableObjectStorage };
}
const copy = (at: number, wakes: number, r: number): Saved => ({ day: DAY, since: NOW - 60 * M, wakes, entries: { x: wakes }, rows: [{ entry: "x", stmt: "s", n: wakes, r, w: 0 }], at, putAt: at, restores: { edge: 0, store: 0, fresh: 1 } });

test("冷唤醒两个入口并发结束: 共用一次加载, 两边的读与唤醒都在 (#1396)", async () => {
  const { s } = storage();
  let last: Saved | null = copy(NOW - M, 5, 0);
  let gets = 0;
  const edge = { get: async () => { gets++; const snap = structuredClone(last); await wait(5); return snap; }, put: async (_u: string, x: Saved) => void (last = structuredClone(x)) };
  const m = new SqlMeter(PERSIST_MS, edge);
  const store = m.wrap(s);
  m.enter("A");
  await store.get("k1");
  const a = m.leave(NOW);
  m.enter("B");
  await store.get("k2");
  const b = m.leave(NOW + 1);
  await Promise.all([a, b]);
  const r = await m.report(NOW + 2);
  assert.equal(gets, 1);
  assert.equal(r.wakes, 6);
  assert.equal(r.entries.A, 1);
  assert.equal(r.entries.B, 1);
  // k1, k2 各 1 行, 冷加载读库 1 行
  assert.equal(r.rowsRead, 3);
  assert.equal(r.restores?.edge, 1);
});

test("边缘副本比库旧: 从库接, 记 stale 与丢段 (#1396)", async () => {
  const { s, kv } = storage();
  kv.set("sql_meter", copy(NOW - 5 * M, 40, 9_000));
  const edge = { get: async () => copy(NOW - 30 * M, 20, 3_000), put: async () => undefined };
  const m = new SqlMeter(PERSIST_MS, edge);
  m.wrap(s);
  const r = await m.report(NOW);
  assert.equal(r.wakes, 41);
  assert.equal(r.rows.find((x) => x.entry === "x")?.r, 9_000);
  assert.equal(r.restores?.store, 1);
  assert.equal(r.restores?.stale, 1);
  assert.equal(r.restores?.edge, 0);
  assert.deepEqual(r.gaps, [{ from: NOW - 5 * M, to: NOW }]);
});

test("边缘副本时间更新但进度更低 (另一支): 仍从库接 (#1396)", async () => {
  const { s, kv } = storage();
  kv.set("sql_meter", copy(NOW - 20 * M, 124, 41_689));
  const edge = { get: async () => copy(NOW - 2 * M, 116, 15_551), put: async () => undefined };
  const m = new SqlMeter(PERSIST_MS, edge);
  m.wrap(s);
  const r = await m.report(NOW);
  assert.equal(r.rows.find((x) => x.entry === "x")?.r, 41_689);
  assert.equal(r.restores?.stale, 1);
  assert.deepEqual(r.gaps, [{ from: NOW - 20 * M, to: NOW }]);
});

test("边缘副本比库新: 用边缘的, 不记 stale (#1396)", async () => {
  const { s, kv } = storage();
  kv.set("sql_meter", copy(NOW - 20 * M, 40, 9_000));
  const edge = { get: async () => copy(NOW - M, 50, 12_000), put: async () => undefined };
  const m = new SqlMeter(PERSIST_MS, edge);
  m.wrap(s);
  const r = await m.report(NOW);
  assert.equal(r.wakes, 51);
  assert.equal(r.restores?.edge, 1);
  assert.equal(r.restores?.stale, undefined);
  assert.equal(r.gaps, undefined);
});

test("边缘写排队: 慢的旧写不会晚于新写落地 (#1396)", async () => {
  const { s } = storage();
  let last: Saved | null = null;
  let puts = 0;
  const edge = { get: async () => null, put: async (_u: string, x: Saved) => { const snap = structuredClone(x); await wait(puts++ === 1 ? 20 : 0); last = snap; } };
  const m = new SqlMeter(PERSIST_MS, edge);
  const store = m.wrap(s);
  m.enter("A");
  await m.leave(NOW);
  m.enter("B");
  await store.get("k1");
  const a = m.leave(NOW + 1);
  m.enter("C");
  await store.get("k2");
  const b = m.leave(NOW + 2);
  await Promise.all([a, b]);
  const day = (m as unknown as { day: Saved }).day;
  assert.deepEqual(last, structuredClone(day));
  assert.equal(last!.entries.C, 1);
});

test("返回行数 ret: toArray, one, next, 迭代, raw 都计, 扫描多读的看得出, 并入与小时桶都留着 (#1396)", async () => {
  // 假游标: 每次扫 10 行, 返回 2 行
  const cursor = () => {
    const rows = [{ v: 1 }, { v: 2 }];
    let i = 0;
    const c = {
      rowsRead: 10,
      rowsWritten: 0,
      toArray: () => rows,
      one: () => rows[0],
      next: () => (i < rows.length ? { done: false, value: rows[i++] } : { done: true, value: undefined }),
      raw: () => rows.map((x) => [x.v])[Symbol.iterator](),
      [Symbol.iterator]() { return c; },
    };
    return c;
  };
  const sql = { exec: () => cursor() } as unknown as SqlStorage;
  const { s } = storage(new Map(), sql);
  const m = new SqlMeter(PERSIST_MS, { get: async () => null, put: async () => undefined });
  const store = m.wrap(s);
  m.enter("q");
  store.sql.exec("SELECT a").toArray();
  store.sql.exec("SELECT b").one();
  const it = store.sql.exec("SELECT c");
  it.next();
  it.next();
  it.next();
  for (const _ of store.sql.exec("SELECT d")) void _;
  for (const _ of store.sql.exec("SELECT e").raw()) void _;
  await store.get(["k1", "k2"]);
  await m.leave(NOW);
  const r = await m.report(NOW + 1);
  const ret = (stmt: string) => r.rows.find((x) => x.stmt === stmt)?.ret;
  assert.deepEqual(["SELECT a", "SELECT b", "SELECT c", "SELECT d", "SELECT e", "kv.get [2]"].map(ret), [2, 1, 2, 2, 2, 2]);
  assert.equal(r.rows.find((x) => x.stmt === "SELECT a")?.r, 10);
  assert.equal(r.byEntry?.q?.ret, 11);
  assert.equal(r.byEntry?.q?.r, 52);
  const hour = r.hours?.find((h) => h.at === NOW);
  assert.equal(hour?.rows.find((x) => x.stmt === "SELECT a")?.ret, 2);
  // 第二段并入累加
  m.enter("q");
  store.sql.exec("SELECT a").toArray();
  await m.leave(NOW + 2);
  assert.equal((await m.report(NOW + 3)).rows.find((x) => x.stmt === "SELECT a")?.ret, 4);
});

test("老数据没有 ret: 并入后保持没有, 不补 (#1396)", async () => {
  const { s, kv } = storage();
  const old = copy(NOW - M, 1, 100);
  old.rows = [{ entry: "q", stmt: "kv.get k", n: 1, r: 1, w: 0 }];
  kv.set("sql_meter", old);
  const m = new SqlMeter(PERSIST_MS, { get: async () => null, put: async () => undefined });
  const store = m.wrap(s);
  m.enter("q");
  await store.get("k");
  await m.leave(NOW);
  const r = await m.report(NOW + 1);
  const row = r.rows.find((x) => x.stmt === "kv.get k");
  assert.equal(row?.r, 2);
  assert.equal(row?.ret, undefined);
});
