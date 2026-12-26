import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope } from "@hx-aioa/protocol";
import { ChatStore } from "../src/chat-store";
import { EventStore } from "../src/store";
import { ownerWho } from "./chat-core";
import { G, setup, topicOf } from "./topic-core";

// #1622: 改卡不再删插群流里的卡 (卡留在原位, 主人定), 内容和议题同一条 UPDATE 记进议题行, 读时盖上
const titleOf = (e: Envelope | undefined) => (e?.kind === "event" ? e.data.topic?.title : undefined);

test("#1622 改卡: 只写议题一行; 实时帧同 id 同 seq 带新内容; 读副本作废那个群", async () => {
  const t = setup();
  const tp = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "白屏" }));
  await t.post("后面又来一条");
  const frames: Envelope[] = [];
  Object.assign(t.core.sockets, { deliverEv: (ev: Envelope) => frames.push(ev) });
  const dirty: string[] = [];
  Object.assign(t.core.ctx.stream, { dirty: (what: string) => dirty.push(what) });
  const writes: string[] = [];
  const raw = t.sql.exec.bind(t.sql);
  Object.assign(t.sql, { exec: (q: string, ...b: unknown[]) => (/^\s*(INSERT|UPDATE|DELETE)/.test(q) && writes.push(q.trim().slice(0, 40)), raw(q, ...b)) });
  await t.api(ownerWho, "PATCH", `/api/v1/chats/${G}/topics/${tp.id}`, { title: "黑屏" });
  assert.deepEqual(writes, ["UPDATE topic SET body = ?, edits = ?, ca"]);
  assert.equal(frames.length, 1);
  assert.deepEqual([frames[0]!.seq, titleOf(frames[0])], [tp.id, "黑屏"]);
  assert.deepEqual(dirty.sort(), ["room", "topics"]);
});

test("#1622 刷新后 (新实例, 只有库): 卡在原位, 内容是改后的; 撤回改卡同样; 群流顺序不变", async () => {
  const t = setup();
  const tp = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "白屏" }));
  await t.post("后面又来一条");
  await t.api(ownerWho, "PATCH", `/api/v1/chats/${G}/topics/${tp.id}`, { title: "黑屏" });
  const cold = () => {
    const store = new EventStore(t.sql, (fn) => fn());
    store.topicStat = new ChatStore(t.sql).topics;
    return store;
  };
  const page = cold().groupBefore(G, Number.MAX_SAFE_INTEGER, 50);
  const card = page.find((e) => e.seq === tp.id);
  assert.equal(titleOf(card), "黑屏");
  assert.deepEqual(page.map((e) => e.seq), [...page.map((e) => e.seq)].sort((a, b) => a - b));
  assert.ok(page.at(-1)!.seq > tp.id, "卡没跳到最底下");
  assert.equal(titleOf(cold().bySeq(tp.id) ?? undefined), "黑屏");
  const r = await t.api(ownerWho, "GET", `/api/v1/chats/${G}/topics/${tp.id}/edits`);
  const edit = (r.body as { edits: { id: number }[] }).edits.at(-1)!.id;
  await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics/${tp.id}/edits/${edit}/revert`);
  assert.equal(titleOf(cold().bySeq(tp.id) ?? undefined), "白屏");
});

test("#1622 断线重连补发: since 之后改过的卡一并补上 (seq 早于 since); 没改过的不补", async () => {
  const t = setup();
  const tp = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "白屏" }));
  const m = await t.post("后面又来一条");
  assert.deepEqual(t.store.withCards([], m.seq).map((e) => e.seq), []);
  await t.api(ownerWho, "PATCH", `/api/v1/chats/${G}/topics/${tp.id}`, { title: "黑屏" });
  const got = t.store.withCards(t.store.sinceIn([G], m.seq, 100), m.seq, [G]);
  assert.deepEqual(got.map((e) => [e.seq, titleOf(e)]), [[tp.id, "黑屏"]]);
  assert.deepEqual(t.store.withCards([], m.seq, ["别的群"]), []);
});

test("#1622 卡被撤回 (删了) 不再叠内容", async () => {
  const t = setup();
  const tp = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "白屏" }));
  await t.api(ownerWho, "PATCH", `/api/v1/chats/${G}/topics/${tp.id}`, { title: "黑屏" });
  const gone = { ...t.store.bySeq(tp.id)!, data: { title: "", severity: "info", topic: { id: tp.id } }, deleted: { by: "u1", at: 1, mode: "delete" } } as unknown as Envelope;
  assert.equal(t.store.cards.apply(gone), gone, "撤回的卡原样返回, 不叠内容");
});
