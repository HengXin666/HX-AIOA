import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope } from "@hx-aioa/protocol";
import { EventStore } from "../src/store";
import { memSql } from "./sql";

// #23241: 发送重发去重不再建 ev_cid 索引, 每条带 cid 的消息少写一个索引行; 10 分钟窗口从内存尾巴答, 尾巴盖不住才往前读

const NOW = 10_000_000;
const SINCE = NOW - 600_000;

const msg = (i: number, ts: number, cid?: string): Envelope =>
  ({ id: `m${i}`, seq: 0, ts, kind: "event", channel: "g", source: { id: "user:u1", name: "u1" }, priority: "happening", data: { text: `${i}` }, ...(cid ? { by: "u1", cid } : {}) }) as Envelope;

// 记下每条读 ev 的语句 (尾巴在内存时 byCid 不该有)
function spied() {
  const sql = memSql();
  const reads: string[] = [];
  const wrapped = { exec: (q: string, ...b: unknown[]) => (/^\s*SELECT\b[\s\S]*\bFROM ev\b/i.test(q) && reads.push(q), sql.exec(q, ...b)) } as unknown as SqlStorage;
  return { sql, wrapped, reads };
}

const evIndexes = (sql: SqlStorage) => sql.exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'ev'").toArray().map((r) => r.name);

test("旧库唤醒删掉 ev_cid; 带 cid 的消息与不带的写一样多的索引行", () => {
  const sql = memSql();
  new EventStore(sql, (fn) => fn());
  sql.exec("CREATE INDEX ev_cid ON ev (cid) WHERE cid IS NOT NULL");
  const store = new EventStore(sql, (fn) => fn());
  assert.ok(!evIndexes(sql).includes("ev_cid"));
  const plain = store.put(msg(1, NOW)).seq;
  const withCid = store.put(msg(2, NOW, "c2")).seq;
  // 一行的计费写 = 表行 + 收下它的部分索引; 两条只差 cid, 收下它们的索引一样
  const covering = (seq: number) => evIndexes(sql).filter((n) => {
    const def = sql.exec<{ sql: string }>("SELECT sql FROM sqlite_master WHERE name = ?", n).one().sql;
    const where = /\bWHERE\b([\s\S]*)$/i.exec(def)?.[1];
    return !where || sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ev WHERE seq = ? AND (${where})`, seq).one().n > 0;
  });
  assert.deepEqual(covering(withCid), covering(plain));
});

test("尾巴在内存: 10 分钟内同 cid 找得到, 窗口外的不算, 不读库", async () => {
  const { wrapped, reads } = spied();
  const store = new EventStore(wrapped, (fn) => fn());
  store.put(msg(1, SINCE - 1, "old"));
  for (let i = 2; i < 50; i++) store.put(msg(i, NOW - 1000 + i, i === 20 ? "c20" : undefined));
  await store.latest(300);
  reads.length = 0;
  assert.deepEqual((await store.byCid("c20", SINCE)).map((e) => e.id), ["m20"]);
  assert.deepEqual(await store.byCid("old", SINCE), []);
  assert.deepEqual(reads, []);
});

test("窗口里的消息比尾巴多 (且填充行 ts 不是落库时刻): 往前按页读到窗口外, 仍找到原来那条", async () => {
  const sql = memSql();
  const store = new EventStore(sql, (fn) => fn());
  store.put(msg(0, SINCE - 5, "before"));
  store.put(msg(1, NOW - 500, "c1"));
  for (let i = 2; i < 400; i++) store.put(msg(i, 1));
  assert.deepEqual((await store.byCid("c1", SINCE)).map((e) => e.id), ["m1"]);
  // 冷实例 (没有尾巴) 同样
  const cold = new EventStore(sql, (fn) => fn());
  assert.deepEqual((await cold.byCid("c1", SINCE)).map((e) => e.id), ["m1"]);
  assert.deepEqual(await cold.byCid("before", SINCE), []);
});
