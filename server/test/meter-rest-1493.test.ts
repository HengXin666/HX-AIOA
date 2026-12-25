import assert from "node:assert/strict";
import { test } from "node:test";
import { CF_SQL_LEGACY, type CfSqlHour, type CfSqlRest, type CfSqlRow } from "@hx-aioa/protocol";
import { topOf } from "../src/ctx/cf-cover";
import { SqlMeter } from "../src/sql-meter";
import { MAX_REST, REST, WRITE_W, foldRest, intoHour, weight } from "../src/sql-meter-hours";
import { memSql } from "./sql";

// #1493: 语句行封顶后溢出的按入口留 (rest), 淘汰按写加权, 不新增落库

const NOW = Date.parse("Thu 2026-12-24 3:10 AM UTC (UTC+00:00)");
const AT = Date.parse("Thu 2026-12-24 3:00 AM UTC (UTC+00:00)");
const row = (entry: string, stmt: string, r: number, w = 0, n = 1): CfSqlRow => ({ entry, stmt, n, r, w, ret: r });

test("写加权: 写 1 行抵读 50 行 (#1493)", () => {
  assert.equal(WRITE_W, 50);
  assert.equal(weight({ r: 10, w: 2 }), 110);
});

test("小时桶溢出: 写多的留成语句行, 挤掉读多的; 溢出按入口进 rest, 不生成 其他|其他, 合计不变 (#1493)", () => {
  const rows: CfSqlRow[] = [];
  for (let i = 0; i < 79; i++) rows.push(row("GET /a", `a${i}`, 100));
  rows.push(row("GET /b", "SELECT b", 30));
  // 次数少, 读 0, 写 1: 按写加权 50 > 30, 顶掉 GET /b
  rows.push(row("ws save", "INSERT INTO t", 0, 1));
  // 比最小一行 (50) 轻的直接进 rest, 最重的那条语句留下
  rows.push(row("GET /c", "SELECT c1", 5), row("GET /c", `SELECT c2 ${"x".repeat(200)}`, 1, 0.5), row("GET /c", "SELECT c3", 8));
  const hours = intoHour({}, rows, new Map([["GET /a", 1]]), 1, NOW);
  const h = hours[AT]!;
  assert.equal(h.rows.length, 80);
  assert.ok(h.rows.some((x) => x.entry === "ws save" && x.stmt === "INSERT INTO t"), "写多的留成语句行");
  assert.ok(!h.rows.some((x) => x.entry === "GET /b"), "读多的被挤出去");
  assert.ok(!h.rows.some((x) => x.entry === "其他"), "没有 其他|其他 行");
  assert.deepEqual(h.rest?.["GET /b"], { n: 1, r: 30, w: 0, stmt: "SELECT b", sr: 30, sw: 0 });
  const c = h.rest?.["GET /c"]!;
  assert.deepEqual([c.n, c.r, c.w, c.sr, c.sw], [3, 14, 0.5, 1, 0.5]);
  assert.equal(c.stmt.length, 100, "语句截到 100 字");
  assert.ok(c.stmt.startsWith("SELECT c2"));
  const sum = (k: "r" | "w") => rows.reduce((n, x) => n + x[k], 0);
  assert.equal(h.rowsRead, sum("r"));
  assert.equal(h.rowsWritten, sum("w"));
  const listed = (k: "r" | "w") => h.rows.reduce((n, x) => n + x[k], 0) + Object.values(h.rest!).reduce((n, x) => n + x[k], 0);
  assert.equal(listed("r"), h.rowsRead);
  assert.equal(listed("w"), h.rowsWritten);
});

test("老数据的 其他|其他 行照读, 不被挤掉 (#1493)", () => {
  const old: CfSqlHour = { at: AT, wakes: 1, rowsRead: 7, rowsWritten: 0, entries: {}, rows: [{ entry: "其他", stmt: "其他", n: 1, r: 7, w: 0 }] };
  const more: CfSqlRow[] = [];
  for (let i = 0; i < 100; i++) more.push(row("GET /a", `a${i}`, 1));
  const h = intoHour({ [AT]: old }, more, new Map(), 0, NOW)[AT]!;
  assert.ok(h.rows.some((x) => `${x.entry}\u0001${x.stmt}` === REST));
  assert.equal(h.rowsRead, 107);
  assert.equal(h.rest?.["GET /a"]?.n, 21);
});

test("rest 封顶 24 个入口, 一样轻的并进其他; 内存溢出行按入口并, 老格式行记遗留 (#1493, #1511)", () => {
  const rest: Record<string, CfSqlRest> = {};
  for (let i = 0; i < 30; i++) foldRest(rest, row(`e${i}`, "s", 1, 1));
  assert.equal(MAX_REST, 24);
  assert.equal(Object.keys(rest).length, 25);
  assert.equal(rest["其他"]?.n, 6);
  assert.equal(rest["其他"]?.w, 6);
  foldRest(rest, row("e3", "其他", 2, 3));
  assert.deepEqual([rest.e3?.r, rest.e3?.w, rest.e3?.stmt], [3, 4, "其他"]);
  // #1511: 老格式 其他|其他 行记遗留, 不并进其他
  foldRest(rest, row("其他", "其他", 4));
  assert.equal(rest["其他"]?.r, 6);
  assert.equal(rest[CF_SQL_LEGACY]?.r, 4);
});

test("每小时大头: rest 记到真实入口, 先按写排 (#1493)", () => {
  const h: CfSqlHour = {
    at: AT,
    wakes: 1,
    rowsRead: 1_215,
    rowsWritten: 201,
    entries: {},
    rows: [row("GET /a", "a", 1_000), row("ws save", "INSERT", 5, 1)],
    rest: { "ws save": { n: 3, r: 10, w: 200, stmt: "UPDATE x", sr: 4, sw: 150 }, "GET /c": { n: 2, r: 200, w: 0, stmt: "SELECT c", sr: 200, sw: 0 } },
  };
  assert.deepEqual(topOf(h), [{ entry: "ws save", r: 15, w: 201 }, { entry: "GET /a", r: 1_000, w: 0 }, { entry: "GET /c", r: 200, w: 0 }]);
});

function fakeStorage() {
  const kv = new Map<string, unknown>();
  const puts: string[] = [];
  const storage = {
    sql: memSql(),
    get: async (k: string) => structuredClone(kv.get(k)),
    put: async (k: string, v: unknown) => (puts.push(k), kv.set(k, structuredClone(v))),
    delete: async (k: string) => kv.delete(k),
  } as unknown as DurableObjectStorage;
  return { storage, kv, puts };
}

test("当天那份溢出进 saved.rest, 报表带 rest, 合计含它, 不多落库 (#1493)", async () => {
  const { storage, kv, puts } = fakeStorage();
  const edge = { get: async () => null, put: async () => undefined };
  const m = new SqlMeter(Number.MAX_SAFE_INTEGER, edge);
  const store = m.wrap(storage);
  for (let i = 0; i < 900; i++) {
    m.enter(`GET /e${i % 3}`);
    await store.get(`k${i}`);
    await m.leave(NOW + i);
  }
  // 来得晚, 写 1 行 (加权 50) 也要顶掉读 1 行的
  m.enter("ws save");
  await store.put("late", 1);
  await m.leave(NOW + 1_000);
  const r = await m.report(NOW + 2_000);
  assert.ok(r.rows.some((x) => x.entry === "ws save" && x.stmt === "kv.put late"), "写的留成语句行");
  assert.ok(!r.rows.some((x) => x.entry === "其他" && x.stmt === "其他"));
  assert.ok(r.rest && Object.keys(r.rest).length > 0);
  assert.ok(r.rest["GET /e0"]!.r > 0);
  const byEntry = Object.values(r.byEntry ?? {});
  assert.equal(r.rowsRead, byEntry.reduce((n, x) => n + x.r, 0));
  assert.equal(r.rowsWritten, byEntry.reduce((n, x) => n + x.w, 0));
  assert.equal(r.otherByEntry?.reduce((n, x) => n + x.r, 0), Object.values(r.rest).reduce((n, x) => n + x.r, 0));
  // 不新增落库: persistMs 极大, 除了入口自己的 put 一次也不落
  assert.deepEqual(puts.filter((k) => k !== "late"), []);
  assert.ok(!kv.has("sql_meter"));
});
