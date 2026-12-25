import assert from "node:assert/strict";
import { test } from "node:test";
import { doneKeys, markDone, runMigrations, type Migration } from "../src/migrations";
import { columnsOf, ensureColumns, hasTable } from "../src/schema";
import { schemaVer } from "../src/schema-ver";
import { memSql } from "./sql";

// #1194 冗余收敛: 加列只有 ensureColumns 一种写法, 启动一次性迁移进 MIGRATIONS 账本

test("ensureColumns: 只补缺的列, 返回补上的列名, 再跑一次什么都不做", () => {
  const sql = memSql();
  sql.exec("CREATE TABLE t (a TEXT)");
  assert.deepEqual([...ensureColumns(sql, "t", [["a", "TEXT"], ["b", "INTEGER NOT NULL DEFAULT 0"], ["c", "TEXT"]])], ["b", "c"]);
  assert.deepEqual([...columnsOf(sql, "t")], ["a", "b", "c"]);
  assert.equal(ensureColumns(sql, "t", [["b", "INTEGER NOT NULL DEFAULT 0"]]).size, 0);
  assert.equal(hasTable(sql, "t"), true);
  assert.equal(hasTable(sql, "nope"), false);
});

const tick = () => new Promise<void>((r) => queueMicrotask(r));
test("经 SchemaVer: 新唤醒判列不再读库, 补列后作废重查 (#1174 #1194)", async () => {
  const sql = memSql();
  let hits = 0;
  const counted = new Proxy(sql, {
    get(t, p) {
      if (p === "exec") return (q: string, ...b: SqlStorageValue[]) => ((/pragma_table_info/i.test(q) && hits++), t.exec(q, ...b));
      return Reflect.get(t, p, t) as unknown;
    },
  });
  const wake = () => schemaVer({ sql: counted } as unknown as DurableObjectStorage).sql;
  sql.exec("CREATE TABLE t (a TEXT)");
  ensureColumns(wake(), "t", [["b", "TEXT"]]);
  // 补列那次作废了缓存, 下一次唤醒查一次库再记下
  ensureColumns(wake(), "t", [["b", "TEXT"]]);
  await tick();
  const before = hits;
  const s2 = wake();
  assert.equal(ensureColumns(s2, "t", [["b", "TEXT"]]).size, 0);
  assert.equal(hasTable(s2, "t"), true);
  assert.equal(hits, before, "第二次唤醒判表判列都读缓存");
  assert.deepEqual([...ensureColumns(s2, "t", [["b", "TEXT"], ["c", "TEXT"]])], ["c"]);
  assert.deepEqual([...columnsOf(wake(), "t")], ["a", "b", "c"]);
});

test("MIGRATIONS 账本: 一条语句读全部标记, 只跑没完成的段, 没写标记的下次再跑", async () => {
  const sql = memSql();
  sql.exec("CREATE TABLE ev_meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL)");
  const ran: string[] = [];
  let ready = false;
  const list: Migration[] = [
    { keys: ["a"], run: () => (ran.push("a"), markDone(sql, "a")) },
    { keys: ["b", "c"], run: () => (ran.push("bc"), markDone(sql, "b"), markDone(sql, "c")) },
    { keys: ["d"], run: async () => (ran.push("d"), ready && markDone(sql, "d")) },
  ];
  assert.equal(await runMigrations(sql, list), 3);
  assert.deepEqual(ran, ["a", "bc", "d"]);
  ran.length = 0;
  assert.equal(await runMigrations(sql, list), 1, "d 没写标记, 下次唤醒再跑");
  assert.deepEqual(ran, ["d"]);
  ready = true;
  await runMigrations(sql, list);
  ran.length = 0;
  let reads = 0;
  const counted = { exec: (q: string, ...b: SqlStorageValue[]) => (reads++, sql.exec(q, ...b)) } as unknown as SqlStorage;
  assert.equal(await runMigrations(counted, list), 0);
  assert.deepEqual(ran, []);
  assert.equal(reads, 1, "都做完时只有一条读标记的语句");
  sql.exec("DELETE FROM ev_meta WHERE k = 'c'");
  assert.deepEqual([...doneKeys(sql, ["a", "b", "c"])].sort(), ["a", "b"]);
  assert.equal(await runMigrations(sql, list), 1, "一段有任一标记缺就重跑");
});
