import assert from "node:assert/strict";
import { test } from "node:test";
import { topicCardKey } from "@hx-aioa/protocol";
import { ownerWho } from "./chat-core";
import { G, setup, topicOf } from "./topic-core";

// #1567: 开议题原来先插卡拿根 seq, 再按去重键删掉重插一次 (换新 seq); 现在第二步原地补议题快照与去重键, 只插一次不删
function evOps(sql: SqlStorage) {
  const n = { insert: 0, delete: 0, update: 0 };
  const raw = sql.exec.bind(sql);
  Object.assign(sql, {
    exec: (q: string, ...b: unknown[]) => {
      const r = raw(q, ...b);
      const k = /^\s*INSERT INTO ev \(/.test(q) ? "insert" : /^\s*DELETE FROM ev WHERE id/.test(q) ? "delete" : /^\s*UPDATE ev /.test(q) ? "update" : null;
      if (k) n[k] += k === "insert" ? 1 : r.toArray().length;
      return r;
    },
  });
  return n;
}

test("开议题只插一次卡, 第二步原地补上议题与去重键 (#1567); 卡的 seq 就是议题 id, 实时帧推的是补好的那版", async () => {
  const t = setup();
  const frames: { seq: number; topic?: number }[] = [];
  Object.assign(t.core.sockets, { deliverEv: (ev: { seq: number; kind: string; data?: { topic?: { id: number } } }) => frames.push({ seq: ev.seq, ...(ev.data?.topic ? { topic: ev.data.topic.id } : {}) }) });
  const ops = evOps(t.sql);
  const tp = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "白屏" }));
  assert.deepEqual(ops, { insert: 1, delete: 0, update: 1 });
  const card = t.store.byDedupe(`system:topic|${topicCardKey(tp.id)}`) ?? t.cards(tp.id)[0];
  assert.equal(card?.seq, tp.id);
  assert.equal(card?.kind === "event" ? card.data.topic?.id : 0, tp.id, "库里是带议题快照的那版");
  assert.equal(t.cards(tp.id).length, 1);
  assert.deepEqual(frames.at(-1), { seq: tp.id, topic: tp.id }, "补好的那版按同 seq 推给端上原地替换");
});

test("改卡卡留原位 (#1622 主人定, 不再跳到群最底下), 内容读时盖上; 结议题照旧换到结单那一刻的 seq", async () => {
  const t = setup();
  const tp = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "白屏" }));
  const ops = evOps(t.sql);
  await t.api(ownerWho, "PATCH", `/api/v1/chats/${G}/topics/${tp.id}`, { title: "黑屏" });
  assert.deepEqual(ops, { insert: 0, delete: 0, update: 0 }, "改卡不删不插不改 ev");
  const card = t.cards(tp.id)[0]!;
  assert.equal(card.seq, tp.id);
  assert.equal(card.kind === "event" ? card.data.topic?.title : "", "黑屏");
  await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics/${tp.id}/close`, { conclusion: "好了" });
  assert.ok(t.cards(tp.id)[0]!.seq > tp.id);
});
