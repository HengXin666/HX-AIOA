import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope } from "@hx-aioa/protocol";
import { EventStore } from "../src/store";
import { EvStore } from "../src/store-ev";
import { memSql } from "./sql";

// #1945: 回执观测反复按去重键查多半没有的回执, 反复读漏发回合的原消息: 门面记住查无的键与按 seq 读过的消息, 经门面的写精确作废; 结果与直接查逐条一致
const SRC = { id: "ctx:g1", name: "a", type: "bot" };
const mk = (id: string, title: string, dedupeKey?: string, ts = 1000) => ({ id, seq: 0, ts, kind: "event", source: SRC, channel: "1001", priority: "happening", data: { title }, ...(dedupeKey ? { dedupeKey } : {}) }) as unknown as Envelope;

function counted() {
  const sql = memSql();
  const n = { dedupe: 0, seq: 0 };
  const exec = sql.exec.bind(sql);
  (sql as { exec: SqlStorage["exec"] }).exec = ((q: string, ...b: unknown[]) => {
    if (/FROM ev WHERE dedupe = \?/.test(q)) n.dedupe++;
    if (/FROM ev WHERE seq = \?/.test(q)) n.seq++;
    return exec(q, ...(b as SqlStorageValue[]));
  }) as SqlStorage["exec"];
  const raw = new EventStore(sql, (fn) => fn());
  return { raw, ev: new EvStore(raw, () => undefined), n };
}

test("#1945 查无的去重键记住: 再查不进库; 写进带这个键的消息立刻查到; 结果同直接查", async () => {
  const { raw, ev, n } = counted();
  const KEYS = Array.from({ length: 600 }, (_, i) => `rcpt:done:${i}`);
  const full = (k: string) => `${SRC.id}|${k}`;
  for (let r = 0; r < 3; r++) for (const k of KEYS) assert.equal(await ev.byDedupeOnce(full(k)), null);
  assert.equal(n.dedupe, KEYS.length, "600 个查无的键各进库一次 (超过 EventStore 自己记的 512 个也不重查)");
  const put = await ev.put(mk("r1", "回执", KEYS[7]));
  assert.equal((await ev.byDedupeOnce(full(KEYS[7]!)))?.seq, put.seq, "写进来立刻查到");
  assert.deepEqual(await ev.byDedupeOnce(full(KEYS[7]!)), raw.byDedupe(full(KEYS[7]!)));
  assert.equal(await ev.byDedupeOnce(full(KEYS[8]!)), null, "别的键照旧查无");
  // 原地改成带新去重键
  const plain = await ev.put(mk("p1", "普通"));
  await ev.rewrite({ ...plain, dedupeKey: KEYS[9] } as Envelope, true);
  assert.equal((await ev.byDedupeOnce(full(KEYS[9]!)))?.id, "p1", "改出这个键立刻查到");
});

test("#1945 按 seq 读过的消息记住: 再读不进库; 覆盖换 seq, 撤回, 清群后与直接读一致", async () => {
  const { raw, ev, n } = counted();
  const a = await ev.put(mk("a", "触发"));
  const b = await ev.put(mk("b", "另一条"));
  n.seq = 0;
  for (let r = 0; r < 3; r++) {
    assert.equal((await ev.bySeqOnce(a.seq))?.id, "a");
    assert.equal(await ev.bySeqOnce(999_999), null);
  }
  assert.equal(n.seq, 2, "各读一次 (没有的也记住)");
  const a2 = await ev.put(mk("a", "覆盖"));
  assert.deepEqual(await ev.bySeqOnce(a.seq), raw.bySeq(a.seq), "同 id 覆盖后旧 seq 同直接读");
  assert.equal((await ev.bySeqOnce(a2.seq))?.data.title, "覆盖");
  await ev.rewrite({ ...a2, deleted: { at: 5, by: "u" } } as unknown as Envelope);
  assert.deepEqual(await ev.bySeqOnce(a2.seq), raw.bySeq(a2.seq), "撤回后同直接读");
  assert.equal((await ev.bySeqOnce(b.seq))?.id, "b");
  await ev.clearGroup("1001", (await ev.head()) + 1);
  assert.deepEqual(await ev.bySeqOnce(b.seq), raw.bySeq(b.seq), "清群后同直接读");
});
