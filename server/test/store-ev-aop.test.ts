import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { AOP_POINTS, type Envelope } from "@hx-aioa/protocol";
import type { ChainAspect } from "../src/aop/run";
import type { Core } from "../src/core";
import { EventStore } from "../src/store";
import { EvStore } from "../src/store-ev";
import { memSql } from "./sql";

// 群消息存储切点 store.ev.* (#1640): 门面与直调 EventStore 结果一字不差, 每个存储方法都过它的切点, replace 切面能整段接管 (下一步 VPS 后端的挂法)
const STORE_POINTS = Object.keys(AOP_POINTS).filter((p) => p.startsWith("store.ev."));
const G = "g1";
const msg = (id: string, text: string, more: Partial<Envelope> = {}): Envelope =>
  ({ id, seq: 0, ts: 1000 + Number(id.slice(1)), kind: "event", channel: G, source: { id: "user:u1", name: "u1", type: "user" }, priority: "happening", data: { title: text, severity: "normal" }, ...more }) as Envelope;

function facade(aspects: (point: string) => ChainAspect[]) {
  const core = { users: { get: () => null, ownerId: () => "u1" }, l2a: { aspects } } as unknown as Core;
  return new EvStore(new EventStore(memSql(), (fn) => fn()), () => core);
}

/** 同一串读写打到一个存储上, 按先后一步步等结果, 收集每一步的结果 (直调 EventStore 是同步值, await 原样拿到)。 */
async function script(s: EventStore | EvStore): Promise<unknown[]> {
  const out: unknown[] = [];
  const a = await s.put(msg("e1", "一"), 1);
  out.push(a, await s.put(msg("e2", "二", { cid: "c2", dedupeKey: "k2" }), 2), await s.put(msg("e3", "三", { topic: 7 }), 3), await s.put(msg("e4", "四", { by: "u2" } as Partial<Envelope>), 4));
  out.push(await s.pendOpen(msg("e5", "开张", { dedupeKey: "k5" })), await s.hold(msg("e3", "三改"), await s.get("e3")), await s.rewriteGoing(msg("e1", "x")), await s.settleInPlace(msg("e1", "x")), await s.rewrite({ ...a, data: { title: "一改", severity: "normal" } } as Envelope));
  out.push(await s.lost("e1"), await s.get("e2"), await s.inChannel(G, 0, 10), await s.inChannelSince(G, 0, 10, true), await s.repliesTo(G, 1, 10), await s.lastBy(G, "user:u1"), await s.lastBefore(G, 1003));
  out.push(await s.topicBefore(7, 99, 5), await s.groupBefore(G, 99, 5), await s.scanBefore(G, 99, 5), await s.unreadBetween(G, 0, 99, "u1", 10), await s.unreadSum(G, 0, "u1", 10, 0), await s.floor());
  out.push(await s.withCards([], 0), await s.bySeq(2), await s.bySeqs([1, 2]), await s.byCid("c2", 0), await s.byDedupe("user:u1|k2"), await s.byDedupePrefix("user:u1|"));
  out.push(await s.since(0, 10), await s.since(0, 10, "event"), await s.sinceIn([G], 0, 10), await s.recentIn([G], 3), await s.before(99, 10, "event"), await s.recent(3), await s.head());
  out.push(await s.latest(2), await s.warmTail());
  out.push(await s.pruneTombstones(Date.now()), await s.clearGroup(G, 3), await s.head());
  return out;
}

test("store.ev.*: 空链与直调 EventStore 结果一致, 没挂 core 时也一样", async () => {
  const direct = await script(new EventStore(memSql(), (fn) => fn()));
  assert.deepEqual(await script(facade(() => [])), direct);
  assert.deepEqual(await script(new EvStore(new EventStore(memSql(), (fn) => fn()), () => undefined)), direct);
});

test("store.ev.*: 每个存储方法都过它登记的切点, 登记表里没有多余的点", async () => {
  const hit = new Set<string>();
  const watch = (p: string): ChainAspect[] => (p.startsWith("store.ev.") ? [{ plugin: "x.watch", mode: "observe", run: () => void hit.add(p) }] : []);
  await script(facade(watch));
  assert.deepEqual([...hit].sort(), [...STORE_POINTS].sort());
  const own = (o: object) => Object.getOwnPropertyNames(o).filter((k) => k !== "constructor" && typeof Object.getOwnPropertyDescriptor(o, k)?.value === "function");
  const facadeMethods = new Set(own(EvStore.prototype));
  const internal = [...readFileSync(new URL("../src/store.ts", import.meta.url), "utf8").matchAll(/^\s+private (?:async )?(\w+)\(/gm)].map((m) => m[1]!);
  for (const m of own(EventStore.prototype).filter((k) => !internal.includes(k))) assert.ok(facadeMethods.has(m), `EventStore.${m} 没经门面`);
});

test("store.ev.bySeq: replace 切面整段接管读, 写照常落 core:", async () => {
  const far = { ...msg("v9", "来自别的后端"), seq: 42 };
  const s = facade((p) => (p === "store.ev.bySeq" ? [{ plugin: "x.vps", mode: "replace", run: (x: { seq: number }) => ({ ev: x.seq === 42 ? far : null }) }] : []));
  const saved = await s.put(msg("e1", "本地"), 1);
  assert.equal(saved.seq, 1);
  assert.deepEqual(await s.bySeq(42), far);
  assert.equal(await s.bySeq(1), null, "replace 不调 next, core: 不跑");
  assert.equal((await s.get("e1"))?.seq, 1, "别的点仍是 core:");
});

test("store.ev.*: 切点异步, around 切面可以等 next 再改结果, replace 切面可以晚些回 (网络后端的挂法)", async () => {
  const tag: ChainAspect = { plugin: "x.tag", mode: "around", writes: [{ field: "out.ev", set: true }], run: async (_x, next) => ({ ev: { ...((await next()) as { ev: Envelope }).ev, cid: "tagged" } }) };
  const s = facade((p) => (p === "store.ev.put" ? [tag] : []));
  assert.equal((await s.put(msg("e1", "一"), 1)).cid, "tagged");
  assert.equal((await s.get("e1"))?.seq, 1, "next 照常落 core:");
  const far = { ...msg("v9", "远端"), seq: 42 };
  const late = (x: { seq: number }) => new Promise((ok) => setTimeout(() => ok({ ev: x.seq === 42 ? far : null }), 5));
  const v = facade((p) => (p === "store.ev.bySeq" ? [{ plugin: "x.vps", mode: "replace", run: late }] : []));
  assert.deepEqual(await v.bySeq(42), far);
});
