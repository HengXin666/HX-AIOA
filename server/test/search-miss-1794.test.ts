import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope } from "@hx-aioa/protocol";
import { EventStore } from "../src/store";
import type { CardOver } from "../src/store-rev";
import type { RunSnap, RunsEdge } from "../src/store-runs";
import { topicSchema, TopicStore } from "../src/topic/store";
import { memSql } from "./sql";

// #1794 第四片: ctx/search 回落在 CF 的读行。搜索扫过的群流段不再因开张卡落定 (整群) 与清墓碑 (全部) 作废重扫;
// 议题卡叠加改过的卡一次读全, 不再每张卡一条 SELECT card。回应与直接读库逐条相同。
const MAX = Number.MAX_SAFE_INTEGER;
const G = "g1";
const SRC = { id: "u1", name: "u1" };

function world(edge: RunsEdge | null = null, sql = memSql()) {
  let read = 0;
  const raw = sql.exec.bind(sql);
  Object.assign(sql, {
    exec: (q: string, ...b: unknown[]) => {
      const cur = raw(q, ...b);
      if (/^\s*SELECT seq, body FROM ev/i.test(q)) read += cur.toArray().length;
      return cur;
    },
  });
  const store = new EventStore(sql, (fn) => fn(), null, edge);
  return { sql, store, reads: () => ((r) => ((read = 0), r))(read) };
}

let n = 0;
const msg = (text: string, extra: Partial<Envelope> = {}): Envelope =>
  ({ id: `m${++n}`, seq: 0, ts: 1_000 + n, kind: "event", source: SRC, priority: "happening", channel: G, data: { text }, ...extra }) as unknown as Envelope;
const card = (state: string): Envelope =>
  ({ id: "turn", seq: 0, ts: 9_000, kind: "event", channel: G, source: SRC, dedupeKey: "turn1", priority: "happening", data: { title: "回合", severity: "info", card: { state, ...(state === "going" ? {} : { parts: [{ text: "好了" }] }) } } }) as Envelope;

// 同搜索的一条 lane: 从最新往旧翻, 页从 10 翻倍到 200
function lane(read: (before: number, limit: number) => Envelope[], budget = 2000): Envelope[] {
  const out: Envelope[] = [];
  let before = MAX;
  let page = 10;
  while (out.length < budget) {
    const want = Math.min(page, budget - out.length);
    const got = read(before, want);
    out.unshift(...got);
    if (got.length < want) break;
    before = got[0]!.seq;
    page = Math.min(page * 2, 200);
  }
  return out;
}
const key = (l: Envelope[]) => l.map((e) => `${e.seq}:${e.id}:${JSON.stringify(e.data)}`);
const scan = (s: EventStore) => lane((b, l) => s.scanBefore(G, b, l));
const truth = (s: EventStore) => lane((b, l) => s.groupBefore(G, b, l, true));

function fakeEdge(): RunsEdge {
  const m = new Map<string, string>();
  return {
    gen: async () => (m.has("gen") ? (JSON.parse(m.get("gen")!) as { gen: string }).gen : null),
    setGen: async (gen) => void m.set("gen", JSON.stringify({ gen })),
    get: async (room) => (m.has(room) ? (JSON.parse(m.get(room)!) as RunSnap) : null),
    put: async (room, s) => void m.set(room, JSON.stringify(s)),
    drop: async (room) => void m.delete(room),
  };
}

test("开张卡落定插进搜索段: 再搜不重扫这个群, 结果与读库相同", () => {
  const w = world();
  for (let i = 0; i < 300; i++) w.store.put(msg(`t${i}`));
  w.store.pendOpen(card("going"));
  for (let i = 0; i < 20; i++) w.store.put(msg(`after${i}`));
  scan(w.store);
  w.reads();
  w.store.settleInPlace(card("done"));
  const got = scan(w.store);
  assert.equal(w.reads(), 0, "落定的卡按号插进段, 不回库");
  assert.deepEqual(key(got), key(truth(w.store)));
  assert.ok(got.some((e) => e.id === "turn"));
});

test("冷实例落定 (段只在边缘): 边缘那份也插进去, 下一个实例接上段不重扫", async () => {
  const edge = fakeEdge();
  const sql = memSql();
  const a = world(edge, sql);
  for (let i = 0; i < 300; i++) a.store.put(msg(`t${i}`));
  a.store.pendOpen(card("going"));
  for (let i = 0; i < 20; i++) a.store.put(msg(`after${i}`));
  await a.store.warmRuns(G);
  scan(a.store);
  await a.store.runsIdle();
  const b = world(edge, sql);
  b.store.settleInPlace(card("done")); // b 内存里没有段, 落定改边缘那份
  await b.store.runsIdle();
  const c = world(edge, sql);
  await c.store.warmRuns(G);
  const got = scan(c.store);
  assert.equal(c.reads(), 0);
  assert.deepEqual(key(got), key(truth(c.store)));
});

test("清墓碑只摘掉被清的行: 别的群段留着, 再搜不重扫, 结果相同", () => {
  const w = world();
  const live: Envelope[] = [];
  for (let i = 0; i < 300; i++) live.push(w.store.put(msg(`t${i}`)));
  const other = "g2";
  for (let i = 0; i < 50; i++) w.store.put(msg(`o${i}`, { channel: other } as Partial<Envelope>));
  for (const v of [live[5]!, live[100]!, live[250]!]) w.store.put({ ...v, deleted: { at: 2_000, mode: "recall" } } as unknown as Envelope);
  scan(w.store);
  lane((b, l) => w.store.scanBefore(other, b, l));
  w.reads();
  assert.ok(w.store.pruneTombstones(3_000) >= 3);
  const got = scan(w.store);
  lane((b, l) => w.store.scanBefore(other, b, l));
  assert.equal(w.reads(), 0, "段只摘掉清掉的墓碑");
  assert.deepEqual(key(got), key(truth(w.store)));
});

function topicCards(k: number) {
  const sql = memSql();
  const w = world(null, sql);
  topicSchema(sql);
  w.store.topicStat = new TopicStore(sql);
  const seqs: number[] = [];
  for (let i = 0; i < k; i++) {
    const ev = w.store.put({ id: `c${i}`, seq: 0, ts: 1_000 + i, kind: "event", channel: G, source: SRC, dedupeKey: `topic:${100 + i}`, priority: "happening", data: { title: `议题 ${i}`, severity: "info", topic: { id: 100 + i } } } as unknown as Envelope);
    seqs.push(ev.seq);
    sql.exec("INSERT INTO topic (id, room, status, body) VALUES (?, ?, 'open', '{}')", 100 + i, G);
  }
  return { sql, w, seqs };
}

test("议题卡叠加只查改过的卡: 盖卡结果不变, 没改过的照原样", () => {
  const t = topicCards(40);
  const over: CardOver = { seq: t.seqs[7]!, data: { title: "改过的卡", severity: "info", topic: { id: 107 } } as never };
  t.sql.exec("UPDATE topic SET card = ?, hc = 1 WHERE id = 107", JSON.stringify(over));
  t.sql.exec("UPDATE topic SET card = ?, hc = 1 WHERE id = 109", JSON.stringify({ seq: 1, data: { title: "旧号的卡" } })); // 结过换了 seq, 不盖
  const got = scan(t.w.store);
  assert.equal(got.find((e) => e.id === "c7")!.data.title, "改过的卡");
  assert.equal(got.find((e) => e.id === "c8")!.data.title, "议题 8");
  assert.equal(got.find((e) => e.id === "c9")!.data.title, "议题 9");
});

test("topic_hc 部分索引 (#1989, 原 topic_card): 按议题查卡只走索引, 没改过的卡查不到行", () => {
  const sql = memSql();
  new EventStore(sql, (fn) => fn());
  topicSchema(sql);
  sql.exec("INSERT INTO topic (id, room, status, body) VALUES (1, 'g', 'open', '{}'), (2, 'g', 'open', '{}')");
  sql.exec("UPDATE topic SET card = '{\"seq\":5}', hc = 1 WHERE id = 2");
  const q = "SELECT card FROM topic INDEXED BY topic_hc WHERE hc IS NOT NULL AND id = ?";
  const plan = sql.exec(`EXPLAIN QUERY PLAN ${q}`, 1).toArray();
  assert.ok(plan.some((r) => String(r.detail).includes("USING INDEX topic_hc")), JSON.stringify(plan));
  assert.deepEqual(sql.exec(q, 1).toArray(), []);
  assert.equal(new TopicStore(sql).cardOf(2)?.seq, 5);
  assert.equal(new TopicStore(sql).cardOf(1), null);
});
