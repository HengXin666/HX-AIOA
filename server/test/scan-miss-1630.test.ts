import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope } from "@hx-aioa/protocol";
import { EventStore, type TailEdge, type TailSnap } from "../src/store";
import { memSql } from "./sql";

// #1630: 读副本回落 (议题页, 群页, 搜索首段) 冷实例按页读 ev; 改后冷实例先接上边缘快照的尾巴 (快照离 head 不远才接), 议题页也从尾巴答。结果与读库逐条一致
const SRC = { id: "u:a", name: "A", type: "user" };
const msg = (i: number, grp: string, topic?: number) =>
  ({ id: `m${i}`, seq: 0, ts: 1000 + i, kind: "chat", source: SRC, channel: grp, priority: "worth_reading", data: { text: `t${i}` }, ...(topic ? { topic } : {}) }) as unknown as Envelope;

function fakeEdge(): TailEdge {
  let body: string | null = null;
  return { get: async () => (body ? (JSON.parse(body) as TailSnap) : null), put: async (s) => void (body = JSON.stringify(s)), drop: async () => void (body = null) };
}

// 数 ev 上 SELECT 返回的行 (都走索引精确取, 返回行即读到的行)
function meter(sql: SqlStorage) {
  const exec = sql.exec.bind(sql);
  let rows = 0;
  sql.exec = ((q: string, ...b: unknown[]) => {
    const r = exec(q, ...b);
    if (/^\s*select\b/i.test(q) && /\bFROM ev\b/.test(q)) rows += r.toArray().length;
    return r;
  }) as typeof sql.exec;
  return { take: () => ((r) => ((rows = 0), r))(rows) };
}

const ids = (l: Envelope[]) => l.map((e) => e.id);

test("冷实例: 快照近时接上尾巴, 议题页与群页从尾巴答且与读库一致; 快照太旧不接照旧读库", async () => {
  const sql = memSql();
  const edge = fakeEdge();
  const a = new EventStore(sql, (fn) => fn(), edge);
  const root = a.put(msg(0, "g1")).seq; // 当议题根
  for (let i = 1; i <= 400; i++) a.put(msg(i, i % 3 ? "g1" : "g2", i % 4 === 0 ? root : undefined));
  a.recent(1000); // 尾巴进内存并写快照
  await a.edgeIdle();
  for (let i = 401; i <= 420; i++) a.put(msg(i, "g1")); // 快照之后又来 20 条 (不超 gap)
  await a.edgeIdle();

  const m = meter(sql);
  const ref = new EventStore(sql, (fn) => fn(), null); // 不接快照, 纯读库当真值
  const top20 = ref.topicBefore(root, Number.MAX_SAFE_INTEGER, 20);
  const topAll = ref.topicBefore(root, Number.MAX_SAFE_INTEGER, 500);
  const grp = ref.groupBefore("g1", Number.MAX_SAFE_INTEGER, 65, true);
  const before = m.take();

  const cold = new EventStore(sql, (fn) => fn(), edge);
  await cold.warmTail();
  const warmRead = m.take();
  assert.deepEqual(ids(cold.topicBefore(root, Number.MAX_SAFE_INTEGER, 20)), ids(top20));
  assert.deepEqual(ids(cold.topicBefore(root, Number.MAX_SAFE_INTEGER, 500)), ids(topAll)); // 不够数但尾巴盖住议题根, 照答
  assert.deepEqual(ids(cold.groupBefore("g1", Number.MAX_SAFE_INTEGER, 65, true)), ids(grp));
  const after = m.take();
  console.log(`冷实例三页 (议题 20, 议题全部 ${topAll.length}, 群 65): 改前读库 ${before} 行, 改后接尾巴 ${warmRead} 行 + 答页 ${after} 行`);
  assert.equal(after, 0);
  assert.ok(warmRead <= 21, `接尾巴只读 MAX 与快照之后的新行: ${warmRead}`);

  // 快照太旧 (之后来了超过 gap 行): 不接, 照旧读库, 结果不变
  for (let i = 421; i <= 520; i++) a.put(msg(i, "g2"));
  const stale = new EventStore(sql, (fn) => fn(), edge);
  await stale.warmTail();
  assert.ok(m.take() <= 1, "快照太旧只读 MAX(seq)");
  assert.deepEqual(ids(stale.topicBefore(root, Number.MAX_SAFE_INTEGER, 20)), ids(ref.topicBefore(root, Number.MAX_SAFE_INTEGER, 20)));
});

test("tailTopicBefore: 尾巴起点晚于议题根且不够数时回落读库, 结果一致", () => {
  const sql = memSql();
  const a = new EventStore(sql, (fn) => fn(), null);
  const root = a.put(msg(0, "g1")).seq;
  for (let i = 1; i <= 60; i++) a.put(msg(i, "g1", i % 2 ? root : undefined));
  a.recent(10); // 尾巴只有最近 10 条, 起点在议题根之后
  const ref = new EventStore(sql, (fn) => fn(), null);
  for (const [before, limit] of [[Number.MAX_SAFE_INTEGER, 3], [Number.MAX_SAFE_INTEGER, 20], [55, 5], [20, 50]] as const) {
    assert.deepEqual(ids(a.topicBefore(root, before, limit)), ids(ref.topicBefore(root, before, limit)), `${before} ${limit}`);
  }
});
