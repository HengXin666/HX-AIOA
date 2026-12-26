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
  const topics = new TopicStore(sql);
  let one = 0;
  let all = 0;
  const raw = sql.exec.bind(sql);
  Object.assign(sql, {
    exec: (q: string, ...b: unknown[]) => {
      if (/^\s*SELECT card FROM topic WHERE id/i.test(q)) one++;
      if (/^\s*SELECT id, card FROM topic WHERE card IS NOT NULL/i.test(q)) all++;
      return raw(q, ...b);
    },
  });
  w.store.topicStat = topics;
  const seqs: number[] = [];
  for (let i = 0; i < k; i++) {
    const ev = w.store.put({ id: `c${i}`, seq: 0, ts: 1_000 + i, kind: "event", channel: G, source: SRC, dedupeKey: `topic:${100 + i}`, priority: "happening", data: { title: `议题 ${i}`, severity: "info", topic: { id: 100 + i } } } as unknown as Envelope);
    seqs.push(ev.seq);
    sql.exec("INSERT INTO topic (id, room, status, body) VALUES (?, ?, 'open', '{}')", 100 + i, G);
  }
  return { sql, w, seqs, counts: () => ({ one, all }) };
}

test("议题卡叠加: 改过的卡一次读全, 扫过几十张卡只一条语句, 盖卡结果不变", () => {
  const t = topicCards(40);
  const over: CardOver = { seq: t.seqs[7]!, data: { title: "改过的卡", severity: "info", topic: { id: 107 } } as never };
  t.sql.exec("UPDATE topic SET card = ? WHERE id = 107", JSON.stringify(over));
  const got = scan(t.w.store);
  assert.deepEqual(t.counts(), { one: 0, all: 1 });
  assert.equal(got.find((e) => e.id === "c7")!.data.title, "改过的卡");
  assert.equal(got.find((e) => e.id === "c8")!.data.title, "议题 8");
});

test("改过的卡超过上限: 照旧逐张读, 结果相同", () => {
  const t = topicCards(300);
  for (let i = 0; i < 260; i++) t.sql.exec("UPDATE topic SET card = ? WHERE id = ?", JSON.stringify({ seq: t.seqs[i], data: { title: `改${i}`, severity: "info", topic: { id: 100 + i } } }), 100 + i);
  const got = scan(t.w.store);
  const c = t.counts();
  assert.equal(c.all, 1);
  assert.ok(c.one > 0);
  assert.equal(got.find((e) => e.id === "c3")!.data.title, "改3");
  assert.equal(got.find((e) => e.id === "c299")!.data.title, "议题 299");
});

test("topic_card 部分索引: 一次读全只走索引", () => {
  const sql = memSql();
  new EventStore(sql, (fn) => fn());
  topicSchema(sql);
  const plan = sql.exec("EXPLAIN QUERY PLAN SELECT id, card FROM topic WHERE card IS NOT NULL LIMIT 257").toArray();
  assert.ok(plan.some((r) => String(r.detail).includes("topic_card")), JSON.stringify(plan));
});
