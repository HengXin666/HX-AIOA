import assert from "node:assert/strict";
import { test } from "node:test";
import type { CfSqlReport } from "@hx-aioa/protocol";
import { coverOf, mergeReports } from "../src/ctx/cf-cover";
import { meterHub, PERSIST_MS, SqlMeter } from "../src/sql-meter";
import { memSql } from "./sql";

// #1165 计量补齐: 落库不再只靠 cron, 入口带耗时与关闭码, 多实例合并并对账

function fakeStorage() {
  const kv = new Map<string, unknown>();
  const puts: string[] = [];
  const storage = {
    sql: memSql(),
    get: async (k: string) => kv.get(k),
    put: async (k: string, v: unknown) => (puts.push(k), kv.set(k, structuredClone(v))),
    delete: async (k: string) => kv.delete(k),
  } as unknown as DurableObjectStorage;
  return { storage, kv, puts };
}

test("计量落库: 入口结束时离上次落库够久才落, 一段时间内多次入口只写一行; cron 也不重复写 (#1165)", async () => {
  const { storage, kv, puts } = fakeStorage();
  const m = new SqlMeter();
  const store = m.wrap(storage);
  const t0 = Date.parse("2026-12-24T01:00:00Z");
  store.sql.exec("CREATE TABLE t (a)");
  for (let i = 0; i < 30; i++) {
    m.enter("GET /x");
    store.sql.exec("SELECT * FROM t").toArray();
    await m.leave(t0 + i * 60_000);
  }
  assert.equal(puts.length, 2, "第 0 分钟与第 20 分钟各落一次");
  await m.persist(t0 + 25 * 60_000);
  assert.equal(puts.length, 2, "cron 离上次不到 20 分钟不写");
  await m.persist(t0 + 20 * 60_000 + PERSIST_MS);
  assert.equal(puts.length, 3);
  // 新唤醒 (内存没了, 没有边缘缓存) 从库里接上, 次数不丢
  const m2 = new SqlMeter();
  m2.wrap(storage);
  const r = await m2.report(t0 + 41 * 60_000);
  assert.equal(r.entries["GET /x"], 30);
  assert.ok((kv.get("sql_meter") as { putAt: number }).putAt > 0);
});

test("计量入口: 记墙钟耗时, ws close 按关闭码分桶, 关闭码不对时记 ? (#1165)", async () => {
  const { storage } = fakeStorage();
  class Fake {
    readonly meter = new SqlMeter();
    constructor() {
      this.meter.wrap(storage);
    }
    async webSocketClose(_ws: unknown, _code: number) {
      await new Promise((r) => setTimeout(r, 15));
    }
    async meterReport(prev: boolean) {
      return this.meter.report(Date.now(), prev);
    }
  }
  meterHub(Fake, ["webSocketClose", "meterReport"]);
  const f = new Fake();
  await f.webSocketClose(null, 1006);
  await f.webSocketClose(null, 1006);
  await f.webSocketClose(null, 1001);
  await (f.webSocketClose as (...a: unknown[]) => Promise<void>)(null, undefined);
  const r = await f.meterReport(false);
  assert.equal(r.entries["ws close 1006"], 2);
  assert.equal(r.entries["ws close 1001"], 1);
  assert.equal(r.entries["ws close ?"], 1);
  assert.ok((r.ms?.["ws close 1006"] ?? 0) >= 20, `耗时 ${r.ms?.["ws close 1006"]}`);
});

const rep = (r: number, w: number, entry: string): CfSqlReport => ({ day: "2026-12-24", since: 0, at: 0, wakes: 2, entries: { [entry]: 3 }, rowsRead: r, rowsWritten: w, rows: [{ entry, stmt: "SELECT 1", n: 3, r, w }], ms: { [entry]: 30 } });

test("多实例合并与对账: 非主 Hub 入口带 [实例], 账单没有 15 分钟桶时不报覆盖率只给全天账单, 没计量的对象标出来 (#1165, #1399)", () => {
  const sql = mergeReports(rep(700, 70, "GET /a"), [{ name: "HxoaWatcher", rep: rep(200, 20, "alarm") }]);
  assert.equal(sql.rowsRead, 900);
  assert.deepEqual(sql.entries, { "GET /a": 3, "[HxoaWatcher] alarm": 3 });
  assert.deepEqual(Object.keys(sql.ms ?? {}), ["GET /a", "[HxoaWatcher] alarm"]);
  assert.deepEqual(sql.parts?.map((p) => p.name), ["主 Hub", "HxoaWatcher"]);
  const o = (id: string, r: number, w: number) => ({ ns: "n", cls: "Hub", id, rowsRead: r, rowsWritten: w, duration: 1 });
  const c = coverOf({ billed: [{ name: "主 Hub", o: o("a", 800, 80), status: "metered" }, { name: "HxoaWatcher", o: o("b", 200, 20), status: "metered" }, { name: "Hub c0ffee", o: o("c", 0, 100), status: "no-user" }], parts: sql.parts ?? [], hours: [], at: 1, billAt: 1, granular: false });
  assert.equal(c.mode, "day");
  assert.deepEqual([c.read, c.write], [0, 0]);
  assert.deepEqual(c.ledger, { day: { r: 1000, w: 200 } });
  assert.deepEqual(c.objects.map((x) => [x.name, x.meteredRead]), [["主 Hub", 700], ["HxoaWatcher", 200], ["Hub c0ffee", undefined]]);
});

test("计量满 800 条语句后不丢数: 新语句按入口并进 rest (#1493, 原 其他 | 其他), 合计不少 (#1165)", async () => {
  const { storage } = fakeStorage();
  const m = new SqlMeter();
  const store = m.wrap(storage);
  store.sql.exec("CREATE TABLE t (a)");
  store.sql.exec("INSERT INTO t VALUES (1)");
  const t0 = Date.parse("2026-12-24T01:00:00Z");
  for (let i = 0; i < 1000; i++) {
    m.enter(`GET /p${i % 300}`);
    store.sql.exec(`SELECT a, ${i} FROM t`).toArray();
    await m.leave(t0 + i);
  }
  const r = await m.report(t0 + 2000);
  // 1000 条查询 + 建表 + 插入, 一条不少
  const rest = Object.entries(r.rest ?? {}).filter(([e]) => e !== "meter").map(([, x]) => x);
  assert.equal([...r.rows.filter((x) => x.entry !== "meter"), ...rest].reduce((n, x) => n + x.n, 0), 1002);
  assert.ok(rest.reduce((n, x) => n + x.n, 0) >= 200);
  assert.ok(!r.rows.some((x) => x.entry === "其他" && x.stmt === "其他"));
});

test("计量满 800 条后来的大头顶掉最小的一行, 不并进其他 (#1281)", async () => {
  const { storage } = fakeStorage();
  // memSql 没有 rowsRead: 读行数记成返回的行数
  const raw = (storage as unknown as { sql: SqlStorage }).sql;
  const exec = raw.exec.bind(raw);
  (storage as unknown as { sql: unknown }).sql = {
    exec: (q: string, ...a: unknown[]) => {
      const c = exec(q, ...(a as SqlStorageValue[]));
      const rows = c.toArray();
      return Object.assign(c, { rowsRead: rows.length, toArray: () => rows });
    },
  };
  const m = new SqlMeter();
  const store = m.wrap(storage);
  store.sql.exec("CREATE TABLE t (a INTEGER PRIMARY KEY)");
  for (let i = 0; i < 50; i++) store.sql.exec("INSERT INTO t VALUES (?)", i);
  const t0 = Date.parse("Thu 2026-12-24 1:00 AM UTC (UTC+00:00)");
  for (let i = 0; i < 900; i++) {
    m.enter(`GET /p${i}`);
    store.sql.exec("SELECT a FROM t WHERE a = 0").toArray();
    await m.leave(t0 + i);
  }
  m.enter("GET /late");
  store.sql.exec("SELECT a FROM t").toArray();
  await m.leave(t0 + 1000);
  const r = await m.report(t0 + 2000);
  assert.equal(r.rows.find((x) => x.entry === "GET /late")?.r, 50, "晚来的整表扫描单独成行");
  // #1493: 挤出去的进 rest
  const rest = Object.entries(r.rest ?? {}).filter(([e]) => e !== "meter").map(([, x]) => x);
  assert.equal([...r.rows.filter((x) => x.entry !== "meter"), ...rest].reduce((n, x) => n + x.r, 0), 900 + 50, "合计不少");
});

test("计量小时桶 (#1342): 跨小时增量按入口+语句分开, 落库仍每 20 分钟一行, putAt 随缓存更新", async () => {
  const { storage, kv, puts } = fakeStorage();
  const m = new SqlMeter();
  const store = m.wrap(storage);
  store.sql.exec("CREATE TABLE t (a)");
  const t0 = Date.parse("2026-12-24T01:10:00Z");
  m.enter("GET /a");
  store.sql.exec("INSERT INTO t VALUES (1)");
  await m.leave(t0);
  m.enter("GET /b");
  store.sql.exec("INSERT INTO t VALUES (2)");
  store.sql.exec("INSERT INTO t VALUES (3)");
  await m.leave(t0 + 3_600_000);
  const r = await m.report(t0 + 3_600_000);
  assert.equal(r.hours?.length, 2);
  assert.equal(r.hours?.[0]?.at, Date.parse("2026-12-24T01:00:00Z"));
  assert.equal(r.hours?.[0]?.rows.find((x) => x.entry === "GET /a")?.w, 1);
  assert.equal(r.hours?.[1]?.rows.filter((x) => x.entry === "GET /b").reduce((n, x) => n + x.w, 0), 2);
  assert.equal(r.hours?.[1]?.entries["GET /b"], 1);
  // 两次入口相隔 1 小时: 各落一次, 没有多余落库
  assert.equal(puts.length, 2);
  assert.equal((kv.get("sql_meter") as { putAt: number }).putAt, t0 + 3_600_000);
  // 新唤醒从库里接上, 小时桶不丢
  const m2 = new SqlMeter();
  m2.wrap(storage);
  const r2 = await m2.report(t0 + 3_700_000);
  assert.equal(r2.hours?.length, 2);
  // #1387 起计量自己的落库也进小时桶, 这里只核业务行
  assert.equal(r2.hours?.[1]?.rows.filter((x) => x.entry !== "meter").reduce((n, x) => n + x.w, 0), 2);
});

test("计量 prev 跨天 (#1344): 新一天第一个入口就查前一天, 先折叠再读, 不拿前天的", async () => {
  const { storage } = fakeStorage();
  const m = new SqlMeter();
  const store = m.wrap(storage);
  store.sql.exec("CREATE TABLE t (a)");
  const t0 = Date.parse("2026-12-24T23:50:00Z");
  m.enter("GET /a");
  store.sql.exec("INSERT INTO t VALUES (1)");
  await m.leave(t0);
  // 跨天后没有别的入口, 直接查 prev: 前一天 (12-24) 的数要回来, 不是空的或更早的
  const prev = await m.report(Date.parse("2026-12-25T00:10:00Z"), true);
  assert.equal(prev.day, "2026-12-24");
  assert.equal(prev.entries["GET /a"], 1);
  assert.ok(prev.rowsWritten >= 1);
});
