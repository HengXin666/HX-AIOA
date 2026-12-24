import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeReports } from "../src/ctx/cf-cover";
import { SqlMeter, seenWith } from "../src/sql-meter";
import { memSql } from "./sql";

// #1193 死接口先计量再删: 入口跨天记录, 换天时并一次 (一天一次写), 报表现算当天
function fakeStorage() {
  const kv = new Map<string, unknown>();
  const puts: string[] = [];
  const storage = { sql: memSql(), get: async (k: string) => structuredClone(kv.get(k)), put: async (k: string, v: unknown) => void (puts.push(k), kv.set(k, structuredClone(v))), delete: async (k: string) => kv.delete(k) } as unknown as DurableObjectStorage;
  return { storage, kv, puts };
}
const D = (d: string, h = 1) => Date.parse(`${d}T0${h}:00:00Z`);

test("入口跨天记录: 换天并前一天, 一天只写一次; 报表含当天; 次数累加, 最后一天取新的", async () => {
  const { storage, puts } = fakeStorage();
  const m = new SqlMeter();
  m.wrap(storage);
  m.enter("GET /a");
  m.enter("GET /a");
  await m.report(D("2026-12-23"));
  let r = await m.report(D("2026-12-23", 2));
  assert.deepEqual(r.seen, { since: "2026-12-23", entries: { "GET /a": { last: "2026-12-23", n: 2 } } });
  m.enter("GET /b");
  r = await m.report(D("2026-12-24"));
  assert.equal(r.seen?.since, "2026-12-23");
  assert.deepEqual(r.seen?.entries["GET /a"], { last: "2026-12-23", n: 2 });
  assert.equal(r.seen?.entries["GET /b"]?.last, "2026-12-24");
  assert.equal(puts.filter((k) => k === "sql_meter_seen").length, 1, "换天写一次");
  m.enter("GET /a");
  await m.report(D("2026-12-25"));
  r = await m.report(D("2026-12-25", 3));
  assert.deepEqual(r.seen?.entries["GET /a"], { last: "2026-12-25", n: 3 }, "跨天后那次并进当天");
  assert.equal(puts.filter((k) => k === "sql_meter_seen").length, 2);
  assert.equal((await m.report(D("2026-12-25", 4), true)).seen, undefined, "前一天的报表不带");
});

test("上线时已有前一天那份: 从它起头, 当天就有两天的数", async () => {
  const { storage, kv } = fakeStorage();
  kv.set("sql_meter_prev", { day: "2026-12-22", since: 0, wakes: 1, entries: { "GET /old": 4 }, rows: [] });
  const m = new SqlMeter();
  m.wrap(storage);
  m.enter("GET /new");
  const r = await m.report(D("2026-12-23"));
  assert.equal(r.seen?.since, "2026-12-22");
  assert.deepEqual(r.seen?.entries["GET /old"], { last: "2026-12-22", n: 4 });
  assert.equal(r.seen?.entries["GET /new"]?.n, 1);
});

test("seenWith 不改入参; 多实例合并带实例名, since 取最早", () => {
  const base = { "GET /a": { last: "2026-12-24", n: 1 } };
  const out = seenWith(base, "2026-12-23", { "GET /a": 2, "GET /z": 0 });
  assert.deepEqual(out, { "GET /a": { last: "2026-12-24", n: 3 } });
  assert.deepEqual(base, { "GET /a": { last: "2026-12-24", n: 1 } });
  const rep = (seen: unknown) => ({ day: "d", since: 0, at: 0, wakes: 0, entries: {}, rowsRead: 0, rowsWritten: 0, rows: [], seen }) as never;
  const m = mergeReports(rep({ since: "2026-12-23", entries: { "GET /a": { last: "2026-12-24", n: 1 } } }), [{ name: "u_x", rep: rep({ since: "2026-12-20", entries: { "GET /a": { last: "2026-12-21", n: 5 } } }) }]);
  assert.equal(m.seen?.since, "2026-12-20");
  assert.deepEqual(Object.keys(m.seen!.entries).sort(), ["GET /a", "[u_x] GET /a"]);
});
