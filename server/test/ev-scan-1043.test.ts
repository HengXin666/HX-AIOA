import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope } from "@hx-aioa/protocol";
import { EventStore } from "../src/store";
import { memSql } from "./sql";

// #1043: 轮询路径上的 ev 查询不再按主键扫全库增量, 不再整群排序, 只要群流时不读议题行
const ev = (i: number, grp: string, topic?: number): Envelope =>
  ({ id: `e${i}`, ts: 1000 + i, kind: "event", channel: grp, source: { id: `s${i % 3}`, name: `s${i % 3}` }, priority: "happening", data: { text: `${i}` }, ...(topic ? { topic } : {}) }) as unknown as Envelope;

function seeded() {
  const sql = memSql();
  const store = new EventStore(sql, (fn) => fn());
  // g1: 群流 20 条, 中间夹 400 条议题消息; g2 到 g9: 各 200 条
  let i = 0;
  for (let k = 0; k < 20; k++) {
    store.put(ev(++i, "g1"));
    for (let t = 0; t < 20; t++) store.put(ev(++i, "g1", 7));
  }
  for (let g = 2; g < 10; g++) for (let k = 0; k < 200; k++) store.put(ev(++i, `g${g}`));
  return { sql, store };
}

function planned(sql: SqlStorage) {
  const out: string[] = [];
  const wrapped = {
    exec: (q: string, ...b: unknown[]) => {
      if (/^\s*select/i.test(q) && /\bFROM ev\b/.test(q)) out.push(sql.exec<{ detail: string }>(`EXPLAIN QUERY PLAN ${q}`, ...b).toArray().map((r) => r.detail).join(" | "));
      return sql.exec(q, ...b);
    },
  } as unknown as SqlStorage;
  return { wrapped, out };
}

const seqs = (l: Envelope[]) => l.map((e) => e.seq);
const old = (sql: SqlStorage, q: string, ...b: unknown[]) => sql.exec<{ seq: number }>(q, ...b).toArray().map((r) => r.seq);

test("多群补拉逐群走索引, 结果与旧 IN 查询一致", () => {
  const { sql, store } = seeded();
  const grps = ["g1", "g3", "g5"];
  assert.deepEqual(seqs(store.sinceIn(grps, 100, 50)), old(sql, "SELECT seq FROM ev WHERE seq > ? AND grp IN (?, ?, ?) ORDER BY seq LIMIT ?", 100, ...grps, 50));
  assert.deepEqual(seqs(store.recentIn(grps, 50)), old(sql, "SELECT seq FROM ev WHERE grp IN (?, ?, ?) ORDER BY seq DESC LIMIT ?", ...grps, 50).reverse());
  const { wrapped, out } = planned(sql);
  const s2 = new EventStore(wrapped, (fn) => fn());
  s2.sinceIn(grps, 100, 50);
  s2.recentIn(grps, 50);
  assert.ok(out.length >= 6);
  for (const p of out) {
    // 原地落定过的行 (#1463) 走 ev_rev
    assert.match(p, /USING INDEX ev_stream \(grp=\? AND seq[<>]\?\).*USING INDEX ev_grp_topic \(grp=\? AND seq[<>]\?\)|USING (COVERING )?INDEX ev_rev \(rev>\?\)/, p); // 起点 MAX(rev) 走覆盖索引 (#1552)
    assert.doesNotMatch(p, /TEMP B-TREE|rowid/, p);
  }
});

test("只要群流时走 ev_stream, 不读议题行", () => {
  const { sql, store } = seeded();
  const stream = old(sql, "SELECT seq FROM ev WHERE grp = 'g1' AND topic IS NULL ORDER BY seq");
  assert.equal(stream.length, 20);
  assert.deepEqual(seqs(store.inChannel("g1", 0, 100, true)), stream);
  assert.deepEqual(seqs(store.groupBefore("g1", Number.MAX_SAFE_INTEGER, 5, true)), stream.slice(-5));
  assert.equal(store.inChannel("g1", 0, 1000).length, 420);
  const { wrapped, out } = planned(sql);
  const s2 = new EventStore(wrapped, (fn) => fn());
  s2.inChannel("g1", 0, 100, true);
  s2.groupBefore("g1", 10_000, 5, true);
  for (const p of out) assert.match(p, /USING INDEX ev_stream/, p);
  // 议题行不进 ev_stream
  assert.equal(sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM ev INDEXED BY ev_stream WHERE grp = 'g1' AND topic IS NULL").one().n, 20);
});

test("取最后一条倒着找, 结果与 MAX 一致", () => {
  const { sql, store } = seeded();
  assert.equal(store.lastBy("g1", "s1"), old(sql, "SELECT MAX(seq) AS seq FROM ev WHERE grp = 'g1' AND json_extract(body, '$.source.id') = 's1'")[0]);
  assert.equal(store.lastBefore("g2", 1000 + 900), old(sql, "SELECT MAX(seq) AS seq FROM ev WHERE grp = 'g2' AND ts < ?", 1900)[0]);
  assert.equal(store.lastBefore("g2", 0), null);
  assert.equal(store.lastBy("g1", "nobody"), null);
});
