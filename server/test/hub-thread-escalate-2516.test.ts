import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxMention, type CtxIdleItem, type CtxIdleRound, type CtxIdleScan, type ThreadSaid } from "@hx-aioa/protocol";
import { IDLE_LOG_KEY, idleRound, type HubThreadSend } from "../src/ctx/idle-run";
import { hubThreadEscalate, threadById } from "../src/ctx/thread";
import { threadSchema, threadStore } from "../src/ctx/thread-store";
import { setup, G, topicOf } from "./topic-core";
import { ownerWho } from "./chat-core";

// #2516 (L5 #2421 ②): Hub 第一级在协作线程里发 escalate, 不再折成群里的卡点; 没线程的命中照旧走卡点
const NOW = 100 * 3_600_000;
const PACKET = { goal: "查清登录页白屏的根因", acceptance: ["给出根因"], done_so_far: "", constraints: [] };

function harness() {
  const kv = new Map<string, unknown>();
  const storage = { get: async (k: string) => kv.get(k), put: async (k: string, v: unknown) => void kv.set(k, v), delete: async (k: string) => kv.delete(k) } as never;
  let n = 100;
  const sent: { to: string[]; text: string }[] = [];
  const core = (scan: CtxIdleScan) =>
    ({
      config: { storage },
      users: { ownerId: () => "u_owner", get: () => ({ name: "Heng_Xin" }) },
      ctx: { store: { grant: (id: string) => (id === "pm" ? { name: "NeKo-PM" } : null), grants: () => [] } },
      pipeline: { fromInput: async (input: { mentions: string[]; text: string }) => (sent.push({ to: input.mentions, text: input.text }), { seq: ++n }) },
      l2a: { aspects: (p: string) => (p === "ctx.idle.scan" ? [{ plugin: "t", run: async () => scan }] : []) },
    }) as never;
  return { core, storage, kv, sent };
}

const hubItem = (over: Partial<CtxIdleItem> = {}): CtxIdleItem => ({ key: "wait_cycle:t9", kind: "wait_cycle", room: "r1", topic: 7, thread: "t9", to: ["ctx:pm"], text: "请总调度拍板: 等待环", hub: { level: 1, stances: [], options: [] }, ...over });

test("第一级有线程: 经线程发 escalate, 群里不发卡点; 送达簿记 thread, 去重键照记 (第二级按它计时)", async () => {
  const h = harness();
  const calls: { thread: string; to: string[] }[] = [];
  const thread: HubThreadSend = async (_c, i) => (calls.push({ thread: i.thread, to: i.to }), 42);
  const r = await idleRound(h.core({ idleAll: false, items: [hubItem()] }), h.storage, NOW, { thread });
  assert.deepEqual(calls, [{ thread: "t9", to: ["ctx:pm"] }]);
  assert.deepEqual(h.sent, [], "没折成群消息");
  assert.deepEqual(r.sent, [{ room: "r1", seq: 42, to: ["NeKo-PM"], keys: ["wait_cycle:t9"], thread: "t9" }]);
  assert.equal((h.kv.get("idle_watch_sent") as Record<string, number>)["wait_cycle:t9"], NOW);
  assert.equal((h.kv.get(IDLE_LOG_KEY) as CtxIdleRound[])[0]!.sent[0]!.thread, "t9");
});

test("没线程的命中 (hop 超限, 租约过期无线程) 与第二级: 照旧经 ctx.idle.alert 发卡点", async () => {
  const h = harness();
  let called = 0;
  const thread: HubThreadSend = async () => (called++, 1);
  const items = [hubItem({ key: "over_rounds:hop", kind: "over_rounds", thread: undefined }), hubItem({ key: "lease_expired:7", kind: "lease_expired", thread: undefined }), hubItem({ key: "wait_cycle:t9:need", to: [], hub: { level: 2, stances: [], options: [] } })];
  const r = await idleRound(h.core({ idleAll: false, items }), h.storage, NOW, { thread });
  assert.equal(called, 0);
  assert.equal(h.sent.length, 1);
  assert.deepEqual(r.sent.map((s) => [s.keys.length, s.thread]), [[3, undefined]]);
});

test("线程发不了 (已结束, 不在, 出错): 退回卡点, 不丢", async () => {
  const h = harness();
  const r = await idleRound(h.core({ idleAll: false, items: [hubItem(), hubItem({ key: "pingpong:t8", kind: "pingpong", thread: "t8" })] }), h.storage, NOW, { thread: async (_c, i) => (i.thread === "t9" ? null : Promise.reject(new Error("boom"))) });
  assert.equal(h.sent.length, 1);
  assert.deepEqual(r.sent[0]!.keys.sort(), ["pingpong:t8", "wait_cycle:t9"]);
});

test("hubThreadEscalate 端到端: 系统身份在线程里发 escalate @ 总调度, 线程转已升级, 账本记一条非影子; 结束的线程回 null", async () => {
  const t = setup();
  threadSchema(t.sql);
  const topic = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "登录页白屏" })).id;
  const a = await t.grant({ kind: "room", channel: G });
  const b = await t.grant({ kind: "room", channel: G });
  const pm = await t.grant({ kind: "room", channel: G });
  const opened = await a.req("POST", `/topics/${topic}/threads`, { to: b.id, mode: "consult", packet: PACKET });
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
  const id = (opened.body as ThreadSaid).thread.id;
  const seq = await hubThreadEscalate(t.core, id, { why: "wait_cycle", to: [ctxMention(pm.id)], text: "请总调度拍板: 等待环" }, NOW);
  assert.ok(seq && seq > 0, `回了群消息 seq ${seq}`);
  const th = threadById(t.core, id)!;
  assert.deepEqual([th.state, th.seq], ["escalated", 2]);
  const ev = (await t.core.store.bySeqs([seq!]))[0]!;
  const data = (ev as { data?: { summary?: string; thread?: { kind?: string } } }).data;
  assert.match(data?.summary ?? "", /升级 \(等待环\): 请总调度拍板/);
  assert.deepEqual([ev.source?.id, ev.mentions, ev.topic, data?.thread?.kind], ["system:thread", [ctxMention(pm.id)], topic, "escalate"]);
  const esc = threadStore(t.sql).escalations(topic, 10);
  assert.deepEqual(esc.map((e) => [e.why, e.thread, e.shadow]), [["wait_cycle", id, false]]);
  assert.equal(await hubThreadEscalate(t.core, "t_none", { why: "pingpong", to: [ctxMention(pm.id)], text: "x" }, NOW), null);
});
