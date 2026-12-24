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

test("多实例合并与对账: 非主 Hub 入口带 [实例], 覆盖率 = 计量合计 / 账单合计, 没计量的对象标出来 (#1165)", () => {
  const sql = mergeReports(rep(700, 70, "GET /a"), [{ name: "HxoaWatcher", rep: rep(200, 20, "alarm") }]);
  assert.equal(sql.rowsRead, 900);
  assert.deepEqual(sql.entries, { "GET /a": 3, "[HxoaWatcher] alarm": 3 });
  assert.deepEqual(Object.keys(sql.ms ?? {}), ["GET /a", "[HxoaWatcher] alarm"]);
  assert.deepEqual(sql.parts?.map((p) => p.name), ["主 Hub", "HxoaWatcher"]);
  const o = (id: string, r: number, w: number) => ({ ns: "n", cls: "Hub", id, rowsRead: r, rowsWritten: w, duration: 1 });
  const c = coverOf([{ name: "主 Hub", o: o("a", 800, 80) }, { name: "HxoaWatcher", o: o("b", 200, 20) }, { name: "Hub c0ffee", o: o("c", 0, 100) }], sql.parts ?? []);
  assert.equal(c.billedRead, 1000);
  assert.equal(c.read, 0.9);
  assert.equal(c.write, 90 / 200);
  assert.deepEqual(c.objects.map((x) => [x.name, x.meteredRead]), [["主 Hub", 700], ["HxoaWatcher", 200], ["Hub c0ffee", undefined]]);
});

test("计量满 800 条语句后不丢数: 新语句并进 其他 | 其他, 合计不少 (#1165)", async () => {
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
  assert.equal(r.rows.reduce((n, x) => n + x.n, 0), 1002);
  assert.ok((r.rows.find((x) => x.entry === "其他" && x.stmt === "其他")?.n ?? 0) >= 200);
});
