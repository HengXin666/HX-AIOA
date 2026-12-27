import assert from "node:assert/strict";
import { test } from "node:test";
import { ownerWho } from "./chat-core";
import { G, MIN, setup, topicOf } from "./topic-core";
import type { TopicEdgeIO, TopicSnap } from "../src/topic/edge";

// #2064: 冷读列议题装出的汇总要记上群并整群回存边缘; 换实例再列同一群不读 topic_sum 也不读待并 (#2038 删掉那行后每个冷实例都重读)

type T = ReturnType<typeof setup>;
const LIST = `/api/v1/chats/${G}/topics`;
const ALL = `${LIST}?all=1`;
const BOT = { id: "bot:ci", name: "CI", type: "bot" };
const SUM_GET = /FROM topic_sum WHERE topic = \?/;
const PENDING = /FROM ev WHERE topic = \? AND seq > \?/;

type Store = { useEdge(e: unknown): void; edgeIdle(): Promise<unknown> } & Record<string, unknown>;
const topics = (t: T) => t.chats.topics as unknown as Store;

function fakeEdge(): TopicEdgeIO<unknown> {
  const m = new Map<string, string>();
  const get = async <X>(k: string) => (m.has(k) ? (JSON.parse(m.get(k)!) as X) : null);
  return {
    gen: async () => (await get<{ gen: string }>("gen"))?.gen ?? null,
    setGen: async (gen) => void m.set("gen", JSON.stringify({ gen })),
    get: (room) => get<TopicSnap<unknown>>(`r/${room}`),
    put: async (room, s) => void m.set(`r/${room}`, JSON.stringify(s)),
    drop: async (room) => void m.delete(`r/${room}`),
  };
}

// 换实例: 内存全丢, 边缘与代号还在
async function wake(t: T): Promise<void> {
  const s = topics(t);
  await s.edgeIdle();
  for (const k of ["per", "lists", "tried", "roomOf", "stale", "saving"]) (s[k] as Map<unknown, unknown> | Set<unknown>).clear();
  s.statReady = false;
  const eq = s.eq as { gen: string | null } | null;
  if (eq) eq.gen = null;
}

async function count(t: T, fn: () => Promise<unknown>): Promise<{ sums: number; pending: number; out: unknown }> {
  const orig = t.sql.exec.bind(t.sql);
  let sums = 0;
  let pending = 0;
  (t.sql as { exec: unknown }).exec = (q: string, ...b: unknown[]) => {
    const c = orig(q, ...b);
    if (SUM_GET.test(q)) sums += c.toArray().length;
    if (PENDING.test(q)) pending += c.toArray().length;
    return c;
  };
  try {
    const out = await fn();
    return { sums, pending, out };
  } finally {
    (t.sql as { exec: unknown }).exec = orig;
  }
}

test("冷读列议题后整群回存边缘, 换实例再列不读汇总也不读待并, 列表相同", async () => {
  const t = setup();
  let ts = Date.now() + 86_400_000;
  const ids: number[] = [];
  for (let k = 0; k < 3; k++) {
    const seed = await t.post("起点", { ts: (ts += MIN) });
    ids.push(topicOf(await t.api(ownerWho, "POST", LIST, { title: `议题${k}`, anchor: seed.seq, seqs: [seed.seq] })).id);
    for (let i = 0; i < 3; i++) await t.post(`第${i}条`, { topic: ids[k], ts: (ts += MIN), ...(i % 2 ? { from: BOT } : {}) });
  }
  await t.api(ownerWho, "POST", `${LIST}/${ids[0]}/close`, { status: "done", conclusion: "结了" });
  // 边缘里还没有这群 (新上的边缘, 或快照被作废): 第一次冷读要读库
  topics(t).useEdge(fakeEdge());
  await wake(t);
  const list = () => t.api(ownerWho, "GET", ALL).then((r) => r.body);
  const first = await count(t, list);
  assert.ok(first.sums > 0, "第一次冷读读汇总");
  await wake(t);
  const again = await count(t, list);
  assert.equal(again.sums, 0, "换实例接上边缘, 不再逐个读 topic_sum");
  assert.equal(again.pending, 0, "待并也从边缘接上");
  assert.deepEqual(again.out, first.out, "列表与第一次相同");
});
