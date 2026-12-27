import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope } from "@hx-aioa/protocol";
import { topicsBefore } from "../src/ctx/read";
import { topicNewest } from "../src/ctx/search-topic";
import { chatCore } from "./chat-core";
import { memSql } from "./sql";

// #1957: 议题范围的搜索原来先整读议题最新 2000 行; 改成按页从新往旧读, 命中够了就停。出的序列与 topicsBefore(...).reverse() 逐条相同 (含收进来的群流行, 撤回, 多个议题)
const G = "1001";
let n = 0;
const msg = (text: string, extra: Partial<Envelope> = {}): Envelope =>
  ({ id: `m${++n}`, seq: 0, ts: 1_000 + n, kind: "event", source: { id: "u1", name: "u1" }, priority: "happening", channel: G, data: { text }, ...extra }) as unknown as Envelope;

function world() {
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
  const t = chatCore(["u_b"], sql);
  return { core: t.core, cold: () => chatCore(["u_b"], sql).core, reads: () => read, zero: () => (read = 0) };
}

async function take(g: AsyncGenerator<Envelope>, k = Infinity): Promise<number[]> {
  const out: number[] = [];
  for await (const e of g) if (out.push(e.seq) >= k) break;
  return out;
}

test("议题按页读: 与整读逐条相同; 只要最新几条时少读", async () => {
  const w = world();
  const s = w.core.store;
  const collected: number[] = [];
  for (let i = 0; i < 400; i++) {
    const topic = i % 5 === 0 ? 8 : 7;
    const e = await s.put(i % 7 === 0 ? msg(`群${i}`) : msg(`议${i}`, { topic }));
    if (i % 7 === 0 && i % 2 === 0) collected.push(e.seq);
    if (i % 11 === 0) await s.put({ ...e, deleted: { at: 5, by: "u1" } } as Envelope);
  }
  const topic = (id: number, col: number[]) => ({ id, room: G, status: "open", title: "t", card: { goal: "", refs: [] }, links: [], by: "user:u_b", at: 1, last: 1, count: 0, collected: col });
  w.core.chats.topics.put(topic(7, collected) as never);
  w.core.chats.topics.put(topic(8, collected.slice(0, 5)) as never);
  const rd = { core: w.core } as never;
  for (const [ids, budget] of [[[7], 2000], [[7], 50], [[7, 8], 2000], [[7, 8], 37], [[8], 3]] as [number[], number][]) {
    const want = (await topicsBefore(rd, ids, Number.MAX_SAFE_INTEGER, budget)).reverse().map((e) => e.seq);
    assert.deepEqual(await take(topicNewest(w.core, ids, budget)), want, `议题 ${ids} 预算 ${budget}`);
  }
  const c1 = w.cold();
  w.zero();
  await topicsBefore({ core: c1 } as never, [7], Number.MAX_SAFE_INTEGER, 2000);
  const before = w.reads();
  const c2 = w.cold();
  w.zero();
  await take(topicNewest(c2, [7], 2000), 20);
  const after = w.reads();
  console.log(`议题 ~330 行, 冷实例命中凑够 20 条就停: ev 读行 改前 ${before} 改后 ${after}`);
  assert.ok(after * 4 < before, `改前 ${before} 改后 ${after}`);
});
