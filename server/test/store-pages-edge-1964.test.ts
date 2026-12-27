import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope } from "@hx-aioa/protocol";
import { EventStore } from "../src/store";
import type { PageEdgeSnap, PagesEdge } from "../src/store-pages";
import { pageRoom, pageTopic } from "../src/store-rev";
import { memSql } from "./sql";

// #1964: 每群群流与每议题最新一页 (#1741) 跨冷唤醒存边缘, 冷实例只补读页尾之后新来的; 原地改 / 按旧号插 (开张卡落定) 就地改页, 不再整页作废。
// 任意写入与冷唤醒之后与直接读库逐条相同
const SRC = { id: "user:u", name: "u", type: "user" };
const CHS = ["1001", "1002"];
const MAX = Number.MAX_SAFE_INTEGER;
let n = 0;
const mk = (ch: string, title: string, topic?: number, id = `m${++n}`): Envelope => ({ id, seq: 0, ts: 1000 + n, kind: "event", source: SRC, channel: ch, priority: "happening", data: { title }, ...(topic ? { topic } : {}) }) as unknown as Envelope;
const card = (ch: string, id: string, state: string, topic?: number): Envelope =>
  ({ id, seq: 0, ts: 9_000, kind: "event", channel: ch, source: SRC, dedupeKey: id, priority: "happening", ...(topic ? { topic } : {}), data: { title: "回合", severity: "info", card: { state, ...(state === "going" ? {} : { parts: [{ text: "好了" }] }) } } }) as Envelope;
const plain = (l: Envelope[]) => l.map((e) => JSON.stringify(e));

function fakeEdge(): PagesEdge {
  const m = new Map<string, string>();
  return {
    gen: async () => (m.has("gen") ? (JSON.parse(m.get("gen")!) as { gen: string }).gen : null),
    setGen: async (gen) => void m.set("gen", JSON.stringify({ gen })),
    get: async (k) => (m.has(k) ? (JSON.parse(m.get(k)!) as PageEdgeSnap) : null),
    put: async (k, s) => void m.set(k, JSON.stringify(s)),
    drop: async (k) => void m.delete(k),
  };
}

function world(edge: PagesEdge | null) {
  const sql = memSql();
  let read = 0;
  const raw = sql.exec.bind(sql);
  Object.assign(sql, {
    exec: (q: string, ...b: unknown[]) => {
      const cur = raw(q, ...b);
      if (/^\s*SELECT seq, body FROM ev/i.test(q)) read += cur.toArray().length;
      return cur;
    },
  });
  const make = () => new EventStore(sql, (fn) => fn(), null, null, edge && { replies: null, pages: edge });
  const w = {
    sql,
    store: make(),
    reads: () => read,
    zero: () => (read = 0),
    cold: async () => {
      await w.store.runsIdle();
      w.store = make();
    },
    truth: () => new EventStore(sql, (fn) => fn()),
  };
  return w;
}

async function page(s: EventStore, ch: string, topic: number | null, before: number, limit: number): Promise<Envelope[]> {
  await s.warmPage(topic ? pageTopic(topic) : pageRoom(ch));
  return topic ? s.topicBefore(topic, before, limit) : s.groupBefore(ch, before, limit, true);
}

test("#1964 随机写入 + 冷唤醒: 最新页与读库逐条相同 (含原地改, 开张卡按旧号落定, 覆盖写, 撤回, 清群)", async () => {
  const w = world(fakeEdge());
  let seed = 5;
  const r = (k: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % k);
  const topicOf = () => (r(4) === 0 ? 9 : undefined);
  for (let i = 0; i < 80; i++) w.store.put(mk(CHS[r(2)]!, `消息 ${i}`, topicOf(), `m${i}`));
  let cards = 0;
  for (let round = 0; round < 300; round++) {
    const op = r(14);
    const id = `m${r(100)}`;
    const ch = CHS[r(2)]!;
    if (op < 4) w.store.put(mk(ch, `新 ${round}`, topicOf()));
    else if (op === 4) {
      const cur = w.store.get(id);
      if (cur) w.store.put({ ...cur, data: { title: `覆盖 ${round}` } } as Envelope);
    } else if (op === 5 || op === 6) {
      const cur = w.store.get(id);
      if (cur) w.store.rewrite({ ...cur, data: { title: `原地 ${round}` } } as Envelope);
    } else if (op === 7) {
      const cur = w.store.get(id);
      if (cur) w.store.put({ ...cur, deleted: { at: 2000 + round, by: "u" } } as Envelope);
    } else if (op === 8 || op === 9) {
      // 开张卡: 先占号 (只在内存), 之后来几条新消息, 再按占的旧号落定; 占着时读的结果与读库不同, 所以同一轮里落定
      const c = { ch, id: `card${++cards}`, topic: topicOf() };
      w.store.pendOpen(card(c.ch, c.id, "going", c.topic));
      for (let i = r(3); i > 0; i--) w.store.put(mk(CHS[r(2)]!, `卡后 ${round}-${i}`, topicOf()));
      if (op === 9) await w.cold();
      w.store.settleInPlace(card(c.ch, c.id, "done", c.topic));
    } else if (op === 10) await w.cold();
    else if (op === 11 && r(8) === 0) w.store.clearGroup(CHS[r(2)]!, w.store.head() - r(20));
    for (let k = 0; k < 2; k++) {
      const topic = r(3) === 0 ? 9 : null;
      const c = CHS[r(2)]!;
      const before = r(3) === 0 ? w.store.head() + 1 - r(30) : MAX;
      const limit = 1 + r(25);
      const got = await page(w.store, c, topic, before, limit);
      const want = topic ? w.truth().topicBefore(topic, before, limit) : w.truth().groupBefore(c, before, limit, true);
      assert.deepEqual(plain(got), plain(want), `第 ${round} 轮 op ${op} ${topic ? `议题 ${topic}` : c} before ${before} limit ${limit}`);
    }
  }
});

test("#1964 冷实例读最新页 + 页里的卡原地改: 改前每次整页重读, 改后只补读新来的", async () => {
  const run = async (edge: PagesEdge | null) => {
    const w = world(edge);
    for (let i = 0; i < 300; i++) w.store.put(mk("1001", `闲聊 ${i}`, i % 4 === 0 ? 9 : undefined));
    let total = 0;
    for (let k = 0; k < 10; k++) {
      await w.cold();
      for (let i = 0; i < 3; i++) w.store.put(mk("1001", `新 ${k}-${i}`, i === 0 ? 9 : undefined));
      for (const topic of [null, 9]) {
        w.zero();
        const got = await page(w.store, "1001", topic, MAX, 50);
        total += w.reads();
        assert.deepEqual(plain(got), plain(topic ? w.truth().topicBefore(9, MAX, 50) : w.truth().groupBefore("1001", MAX, 50, true)));
      }
      const last = w.store.groupBefore("1001", MAX, 1, true)[0]!;
      w.store.rewrite({ ...last, data: { title: `改 ${k}` } } as Envelope);
      w.zero();
      const got = await page(w.store, "1001", null, MAX, 50);
      total += w.reads();
      assert.deepEqual(plain(got), plain(w.truth().groupBefore("1001", MAX, 50, true)));
    }
    return total;
  };
  const before = await run(null);
  const after = await run(fakeEdge());
  console.log(`10 个冷实例各读一次群流与议题最新页 (各 50 条), 再改页里一条读一次: ev 读行 改前 ${before} 改后 ${after}`);
  assert.ok(after * 5 < before, `改前 ${before} 改后 ${after}`);
});
