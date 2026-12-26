import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope, Topic } from "@hx-aioa/protocol";
import { G, setup } from "./topic-core";
import { meterWrites } from "./write-meter";

// #1616: 发进议题的条数攒着写 (水位之后的待并读时现算), 攒满 16 条按发送者合成一句; 随机发, 覆盖, 挪议题, 撤回, 换实例: 汇总与整段扫逐项一致
const WHO = "COALESCE(json_extract(body, '$.by'), json_extract(body, '$.source.id'))";
const msg = (id: string, topic: number, by: string, ts: number) => ({ id, ts, kind: "message", source: { id: by, name: by.toUpperCase(), type: "user" }, channel: G, topic, data: { text: id } }) as unknown as Envelope;
type Mem = { statReady: boolean; marks: Map<number, unknown>; pend: Map<number, unknown>; per: Map<number, unknown> };

function run(seed0: number, n: number, wakeEvery: number, senders: string[]) {
  const t = setup();
  const ids = [1, 2, 3];
  for (const id of ids) t.chats.topics.put({ id, room: G, status: "open", title: `议题${id}`, by: "x", collected: [], last: 0 } as unknown as Topic);
  t.chats.topics.stats(ids);
  const w = meterWrites(t.sql);
  let seed = seed0;
  const rnd = (k: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % k);
  const check = (why: string) => {
    const got = new Map<number, string[]>();
    const last = new Map<number, number>();
    for (const { id, row } of t.chats.topics.stats(ids)) {
      got.set(id, [...(got.get(id) ?? []), `${row.who}|${row.n}|${row.first}|${row.name}`]);
      last.set(id, Math.max(last.get(id) ?? 0, row.last));
    }
    for (const id of ids) {
      const own = t.sql.exec<{ who: string; n: number; last: number; first: number; name: string }>(`SELECT ${WHO} AS who, COUNT(*) AS n, MAX(ts) AS last, MIN(seq) AS first, json_extract(body, '$.source.name') AS name FROM ev WHERE topic = ? AND gone IS NULL GROUP BY who`, id).toArray();
      assert.deepEqual([...(got.get(id) ?? [])].sort(), own.map((r) => `${r.who}|${r.n}|${r.first}|${r.name}`).sort(), `${why}, 议题 ${id}`);
      assert.equal(last.get(id) ?? 0, own.length ? Math.max(...own.map((r) => r.last)) : 0, `${why}, 议题 ${id} last`);
    }
  };
  let adds = 0;
  for (let i = 0; i < n; i++) {
    const over = rnd(5) === 0 && i > 5;
    const id = over ? `m${i - 1 - rnd(Math.min(i, 5))}` : `m${i}`;
    if (!over) adds++;
    t.store.put({ ...msg(id, 1 + rnd(3), senders[rnd(senders.length)]!, 1000 + i), ...(rnd(15) === 0 ? { deleted: { at: 1 } } : {}) } as Envelope);
    if (wakeEvery && i % wakeEvery === wakeEvery - 1) {
      const m = t.chats.topics as unknown as Mem;
      m.statReady = false, m.marks.clear(), m.pend.clear(), m.per.clear();
    }
    if (i % 7 === 0 || i > n - 5) check(`第 ${i} 条`);
  }
  return { writes: w.by.topic_stat ?? 0, adds };
}

test("随机发, 覆盖, 挪议题, 撤回, 换实例: 汇总 (n, first, name, last) 与整段扫逐项一致", () => {
  for (const s of [3, 11, 29]) run(s, 400, 37, ["x", "y", "z"]);
  run(5, 300, 0, ["x", "y"]);
});

test("满载写: 新消息不再每条写一行, 汇总写降到每条 0.2 行以内", () => {
  const { writes, adds } = run(17, 2000, 0, ["agent", "agent", "agent", "owner"]);
  assert.ok(writes / adds <= 0.2, `每条新消息 ${(writes / adds).toFixed(3)} 行 (写 ${writes}, 新消息 ${adds})`);
  console.log(`# 写 ${writes} 行, 新消息 ${adds} 条, 每条 ${(writes / adds).toFixed(3)} 行`);
});
