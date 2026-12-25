import assert from "node:assert/strict";
import { test } from "node:test";
import { PERSIST_MS, SqlMeter } from "../src/sql-meter";
import { WHO_OWNER, WHO_SYSTEM, whoOfAttachment, whoOfPrincipal } from "../src/sql-meter-who";
import { memSql } from "./sql";

// #1519: 计量按 "谁" (外接令牌, Agent key, 子号, 主人) 另记一份; 原合计不动, 各 "谁" 之和等于合计, 不新增落库

const NOW = Date.parse("Fri 2026-12-25 8:10 PM UTC (UTC+00:00)");
const AT = Date.parse("Fri 2026-12-25 8:00 PM UTC (UTC+00:00)");

// 游标带 rowsRead / rowsWritten (按返回行与改动行算), 计量按它记
function sqlWithRows(): SqlStorage {
  const base = memSql();
  return {
    exec(q: string, ...b: SqlStorageValue[]) {
      const cur = base.exec(q, ...b);
      const rows = cur.toArray();
      return { toArray: () => rows, one: () => cur.one(), rowsRead: rows.length, rowsWritten: cur.rowsWritten };
    },
  } as unknown as SqlStorage;
}

function meter() {
  const kv = new Map<string, unknown>();
  let puts = 0;
  const s = { sql: sqlWithRows(), get: async (k: string) => kv.get(k), put: async (k: string, v: unknown) => void (puts++, kv.set(k, structuredClone(v))), delete: async () => true } as unknown as DurableObjectStorage;
  const m = new SqlMeter(PERSIST_MS, { get: async () => null, put: async () => undefined });
  const store = m.wrap(s);
  store.sql.exec("CREATE TABLE t (id INTEGER PRIMARY KEY)");
  for (let i = 0; i < 10; i++) store.sql.exec("INSERT INTO t (id) VALUES (?)", i);
  return { m, store, puts: () => puts };
}

const readAll = (store: DurableObjectStorage) => store.sql.exec("SELECT id FROM t").toArray();
const total = (by: Record<string, { r: number; w: number }>, k: "r" | "w") => Object.values(by).reduce((n, x) => n + x[k], 0);

test("同一入口两把令牌: 分开记次数与行读, 各 谁 之和等于合计 (#1519)", async () => {
  const { m, store } = meter();
  for (let i = 0; i < 3; i++) {
    m.enter("GET /api/v1/ctx/rooms/{room}/messages");
    m.as("ctx:ctx_a", "小茉");
    readAll(store);
    await m.leave(NOW);
  }
  m.enter("GET /api/v1/ctx/rooms/{room}/messages");
  m.as("ctx:ctx_b", "澈明");
  readAll(store);
  await m.leave(NOW);
  m.enter("rpc mailIn");
  readAll(store);
  await m.leave(NOW);
  const r = await m.report(NOW + 1);
  const by = r.byWho!;
  assert.equal(by["ctx:ctx_a"]?.n, 3);
  assert.equal(by["ctx:ctx_a"]?.r, 30);
  assert.equal(by["ctx:ctx_a"]?.name, "小茉");
  assert.equal(by["ctx:ctx_b"]?.r, 10);
  assert.deepEqual(by["ctx:ctx_a"]?.top[0], { entry: "GET /api/v1/ctx/rooms/{room}/messages", r: 30, w: 0 });
  assert.ok(by[WHO_SYSTEM]!.r >= 10, "RPC 与建表记在系统名下");
  assert.equal(total(by, "r"), r.rowsRead, "各 谁 行读之和 = 合计");
  assert.equal(total(by, "w"), r.rowsWritten, "各 谁 行写之和 = 合计");
  assert.equal(Object.values(by).reduce((n, x) => n + x.n, 0), Object.values(r.entries).reduce((n, x) => n + x, 0), "次数之和 = 入口次数");
  const hour = r.hours?.find((h) => h.at === AT);
  assert.equal(hour?.who?.["ctx:ctx_a"]?.r, 30, "小时桶也按谁记 (满载用)");
});

test("并发入口交错: 游标创建时的 谁 定归属, 不串 (#1519)", async () => {
  const { m, store } = meter();
  m.enter("A");
  m.as("key:k_a", "巡群");
  const cur = store.sql.exec("SELECT id FROM t");
  m.enter("B");
  m.as("ctx:ctx_b");
  cur.toArray();
  readAll(store);
  await m.leave(NOW);
  const r = await m.report(NOW + 1);
  assert.equal(r.byWho?.["key:k_a"]?.r, 10);
  assert.equal(r.byWho?.["ctx:ctx_b"]?.r, 10);
});

test("不新增落库: 一次入口结束只写原来那一行 KV (#1519)", async () => {
  const { m, store, puts } = meter();
  m.enter("A");
  m.as("ctx:ctx_a");
  readAll(store);
  await m.leave(NOW);
  m.enter("B");
  m.as("ctx:ctx_b");
  readAll(store);
  await m.leave(NOW + 1000);
  assert.equal(puts(), 1, "20 分钟内只落一次当天那份");
});

test("鉴权结果与长连接附件归到 谁 (#1519)", () => {
  assert.deepEqual(whoOfPrincipal({ owner: true }), [WHO_OWNER, undefined]);
  const key = { id: "k_1", name: "巡群" } as never;
  assert.deepEqual(whoOfPrincipal({ owner: false, key }), ["key:k_1", "巡群"]);
  assert.deepEqual(whoOfPrincipal({ owner: false, key, member: { user: { id: "u_2" } as never, session: "" } }), ["user:u_2", undefined]);
  assert.deepEqual(whoOfAttachment({ ctx: "ctx_9", name: "小茉" }), ["ctx:ctx_9", "小茉"]);
  assert.deepEqual(whoOfAttachment({ keyId: "k_3" }), ["key:k_3", undefined]);
  assert.deepEqual(whoOfAttachment({ uid: "u_4", member: true }), ["user:u_4", undefined]);
  assert.deepEqual(whoOfAttachment({ uid: "u_owner" }), [WHO_OWNER, undefined]);
});
