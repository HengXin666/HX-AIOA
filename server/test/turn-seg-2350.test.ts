import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxMention, turnApply, turnCarry, turnDup, turnSegNo, type CloudMessage, type CtxGrantTarget, type Envelope, type EventInput, type MsgCard, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { TURN_UNREACH } from "../src/cloud-agent/bridge-seg";
import { TIMER_BRIDGE, bridgeSeed, fireBridge, preWatchBridge, type BridgeWatch } from "../src/cloud-agent/bridge-watch";
import { normalizeMessage } from "../src/cloud-agent/render";
import { WatchStore } from "../src/cloud-agent/watch";
import { bridge as bridgeHook } from "../src/cloud-agent/webhook";
import { CtxService } from "../src/ctx/service";
import { TurnRing } from "../src/ctx/turn-seg";
import { FileStore } from "../src/files/store";
import { SenderStore } from "../src/senders";
import { Timers } from "../src/timers";
import { OWNER_UID, chatCore } from "./chat-core";
import { memSql } from "./sql";
import { forwarded } from "./bridge-wait";

// #2350 P5: 多段回复按段号不丢; 假网关就是 env.msgs, 同一个 sql 与 storage 再建一次实例就是杀掉 DO 后恢复
const WS = "w:team", G1 = "1001", ISSUER = "u_in", PEER = "u_two", BASE = "https://cloud.test";
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
const proj: Project = { id: "j:a", workspace: WS, name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 };
const SENT = { messageId: "m1", agentId: "a1", accountId: "acc", projectId: "p1", text: "转发" };
type Seg = { turn: string; n: number; src: string; text: string };
type Env = { sql: SqlStorage; kv: Map<string, unknown>; alarm: number | null; msgs: CloudMessage[]; down: number; got: Seg[] };

async function at<T>(now: number, fn: () => Promise<T>): Promise<T> {
  const real = Date.now;
  Date.now = () => now;
  try {
    return await fn();
  } finally {
    Date.now = real;
  }
}

function instance(env: Env) {
  const t = chatCore([ISSUER, PEER], env.sql);
  const ctx = new CtxService(t.sql, null, () => t.core);
  // 下游: 收到的每一段都记下 (同一段可能重推), 验收时按 (turn, n) 去重
  const turn = ctx.stream.turn.bind(ctx.stream);
  ctx.stream.turn = (x, now) => (env.got.push({ turn: x.turn, n: x.n, src: x.src, text: x.text }), turn(x, now));
  const files = new FileStore(t.sql, { put: async () => ({ size: 0 }) } as never, undefined);
  const gateway = { plugin: "test", run: async (x: { projectId?: string }) => ({ accountId: "acc", projectId: x.projectId, messageId: "m1" }) };
  Object.assign(t.core, { ctx, files, config: { settings: async () => ({}) }, l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : []) } });
  Object.assign(t.core.presence, { touch: () => undefined });
  Object.assign(t.core.pipeline, { senders: new SenderStore(t.sql), timers: { set: async () => undefined }, files });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  const storage = { get: async (k: string) => env.kv.get(k), put: async (k: string, v: unknown) => void env.kv.set(k, v), delete: async (k: string) => void env.kv.delete(k), getAlarm: async () => env.alarm, setAlarm: async (x: number) => void (env.alarm = x), deleteAlarm: async () => void (env.alarm = null) } as unknown as DurableObjectStorage;
  const timers = new Timers(storage);
  timers.declareSoft([TIMER_BRIDGE]);
  const store = new WatchStore<BridgeWatch>(() => bridgeSeed(ctx.store.openTurns(), () => ({ uid: ISSUER, agentId: "a1", accountId: "acc", projectId: "p1" })));
  const pctx = { core: () => t.core, timers } as never;
  // 停应答: down 次取会话都失败
  const messages = async () => {
    if (env.down > 0) throw (env.down--, new Error("网关不应答"));
    return env.msgs.map((m) => ({ ...m }));
  };
  const svc = { uid: ISSUER, messages, direct: async () => ({ base: BASE, token: "tk" }), hookSecrets: async () => null, fetch: async () => new Response("", { status: 404 }) };
  const alarm = async () => {
    const now = env.alarm!;
    env.alarm = null;
    await at(now, () => timers.drain(now, async (name) => (name === TIMER_BRIDGE ? fireBridge(() => svc as never, store, pctx, now) : undefined)));
    return now;
  };
  const hook = (now: number) => at(now, () => bridgeHook(svc as never, { bridges: store, ctx: pctx } as never, t.core as never, "gw", { type: "message.completed", replyTo: "m1", botId: "a1", status: "done" }, SENT));
  return { ...t, ctx, store, pctx, alarm, hook };
}

async function begin(env: Env) {
  const a = instance(env);
  a.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of [ISSUER, PEER]) a.projects.joinWorkspace(WS, u, "member");
  a.projects.ensureProject(proj);
  a.projects.place(G1, "j:a", 0);
  const r = await a.ctx.store.issue(ISSUER, { kind: "cloud-user", name: "Hark", product: "hark", scope: { kind: "room", channel: G1 }, perms: ["read"], mention: { mode: "all" }, ttlMs: 86_400_000 });
  a.ctx.store.update({ ...a.ctx.store.grant(r.grant.id)!, target: TARGET });
  a.ctx.store.join(a.ctx.store.grant(r.grant.id)!);
  const input = messageInput({ text: "@Hark 跑个长任务" }) as EventInput;
  Object.assign(input, { channel: G1, mentions: [ctxMention(r.grant.id)] });
  const ev = await a.core.pipeline.fromInput(input, { source: { id: `user:${PEER}`, name: PEER, type: "user" }, by: PEER } as never, { action: "push", channels: ["ws"], reason: "测试" } as never);
  await forwarded(a.ctx, r.grant.id, ev.seq);
  return { a, hark: r.grant.id };
}

const fresh = (): Env => ({ sql: memSql(), kv: new Map(), alarm: null, msgs: [], down: 0, got: [] });
const msg = (env: Env, id: string, role: "user" | "assistant", raw: Record<string, unknown>, at = env.msgs.length + 1) => normalizeMessage({ id, role, createdAt: at, ...raw }, { gateway: "gw", base: BASE, accountId: "acc" });
const add = (env: Env, id: string, role: "user" | "assistant", raw: Record<string, unknown>) => env.msgs.push(msg(env, id, role, raw));
const cardsOf = async (x: ReturnType<typeof instance>, hark: string) => (await x.core.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50)).filter((e: Envelope) => e.source?.id === `ctx:${hark}` && e.kind === "event" && !!e.data.card);
const texts = (ev: Envelope | undefined) => (ev?.kind === "event" ? ev.data.card!.parts : []).flatMap((p) => (p.type === "markdown" ? [p.text] : []));
const uniq = (got: Seg[]) => [...new Map(got.map((s) => [`${s.turn}|${s.n}`, s])).values()].sort((x, y) => x.n - y.n);

test("5 段间隔不等, 流式增长, 中途停应答再恢复, 第 3 段处杀 DO 恢复: 下游按段号收齐无重无缺, 回合卡不重复", async () => {
  const env = fresh();
  const { a, hark } = await begin(env);
  const T0 = Date.now();
  await at(T0, () => preWatchBridge(a.store, a.pctx, { uid: ISSUER, gateway: "gw", mid: "m1", agentId: "a1", accountId: "acc", projectId: "p1" }));
  add(env, "m1", "user", { text: "转发" });
  add(env, "r1", "assistant", { text: "段1" });
  await a.hook(T0 + 1000);
  assert.deepEqual(uniq(env.got).map((s) => s.n), [1], "首段回调接上卡就推第 1 段");
  await a.alarm(); // 间隔不等: 这一轮没有新段
  add(env, "r2", "assistant", { text: "段2" });
  await a.alarm();
  // 流式增长: 第 3 段还在写时不推, 写完才推
  add(env, "r3", "assistant", { text: "段3写到一", jobStatus: "running" });
  await a.alarm();
  assert.deepEqual(uniq(env.got).map((s) => s.n), [1, 2], "还在生成的那条不算段");
  env.msgs[env.msgs.length - 1] = msg(env, "r3", "assistant", { text: "段3写完了" }, 4);
  // 停应答 3 次再恢复
  env.down = 3;
  for (let i = 0; i < 3; i++) await a.alarm();
  assert.equal(a.store.list().length, 1, "取不到时不停");
  await a.alarm();
  assert.deepEqual(uniq(env.got).map((s) => s.n), [1, 2, 3]);
  // 第 3 段处杀 DO: 内存全丢 (盯梢行, 游标, 段环, 卡的中间版)
  const b = instance(env);
  add(env, "r4", "assistant", { text: "段4" });
  await b.alarm();
  assert.deepEqual(texts((await cardsOf(b, hark))[0]), ["段1", "段2", "段3写完了", "段4"], "恢复后卡按会话重画再接新的, 不重复");
  // 连续取不到超过 5 次: 标疑似掉线, 照旧盯着不静默停
  env.down = 6;
  for (let i = 0; i < 6; i++) await b.alarm();
  assert.equal(b.store.list()[0]?.doing, TURN_UNREACH, "卡上动态写疑似掉线");
  assert.equal(b.ctx.store.bm.factsOf(b.ctx.store.bridgeByMid("gw", "m1")!).probe?.ok, false, "转发记录的事实记了问不到");
  assert.equal(b.ctx.store.bridgeByMid("gw", "m1")?.state, "watching", "回合还开着");
  add(env, "r5", "assistant", { text: "段5" });
  await b.alarm();
  assert.equal(b.ctx.store.bm.factsOf(b.ctx.store.bridgeByMid("gw", "m1")!).seg, 5, "段号进转发记录");
  add(env, "u2", "user", { text: "下一句" });
  await b.alarm();
  const got = uniq(env.got);
  assert.deepEqual(got.map((s) => [s.n, s.src, s.text]), [[1, "r1", "段1"], [2, "r2", "段2"], [3, "r3", "段3写完了"], [4, "r4", "段4"], [5, "r5", "段5"]], "按段号收齐无缺");
  assert.equal(new Set(got.map((s) => s.turn)).size, 1, "同一回合");
  for (const s of env.got) assert.equal(got[s.n - 1]!.src, s.src, "重推的同号段内容相同 (无重)");
  const done = await cardsOf(b, hark);
  assert.equal(done.length, 1);
  assert.equal(done[0]?.kind === "event" && done[0].data.card?.state, "done");
  assert.deepEqual(texts(done[0]), ["段1", "段2", "段3写完了", "段4", "段5"], "落定的卡回复齐全不重复");
});

test("没接上卡不推游标: 那一段下一轮重接, 卡上只一份, 段号不跳", async () => {
  const env = fresh();
  const { a, hark } = await begin(env);
  const T0 = Date.now();
  await at(T0, () => preWatchBridge(a.store, a.pctx, { uid: ISSUER, gateway: "gw", mid: "m1", agentId: "a1", accountId: "acc", projectId: "p1" }));
  add(env, "m1", "user", { text: "转发" });
  add(env, "r1", "assistant", { text: "段1" });
  await a.hook(T0 + 1000);
  add(env, "r2", "assistant", { text: "段2" });
  add(env, "r3", "assistant", { text: "段3" });
  const more = a.ctx.bridgeMore.bind(a.ctx);
  let fail = 1;
  a.ctx.bridgeMore = async (g, m, step) => {
    if (step.op === "append" && step.ids?.[0] === "r3" && fail-- > 0) throw new Error("写卡失败");
    return more(g, m, step);
  };
  await a.alarm();
  assert.deepEqual(uniq(env.got).map((s) => s.n), [1, 2], "第 3 段没接上, 不推");
  assert.equal(a.store.list()[0]?.cur, "r2", "游标停在接上的最后一条");
  await a.alarm();
  assert.deepEqual(texts((await cardsOf(a, hark))[0]), ["段1", "段2", "段3"]);
  assert.deepEqual(uniq(env.got).map((s) => s.n), [1, 2, 3]);
});

test("回合卡按上游消息 id 去重, 段号连续跨张; 段环按 tid 续 (长轮询)", () => {
  const head = { title: "t", who: "w", at: 1 };
  const c1 = turnApply(null, { op: "append", parts: [{ type: "markdown", text: "a" }], ids: ["x1"] }, head, 2);
  const c2 = turnApply(c1, { op: "append", parts: [{ type: "markdown", text: "b" }], ids: ["x2"] }, head, 3);
  assert.ok(turnDup(c2, { op: "append", parts: [{ type: "markdown", text: "a" }], ids: ["x1"] }));
  const same = turnApply(c2, { op: "append", parts: [{ type: "markdown", text: "a" }], ids: ["x1"] }, head, 4);
  assert.equal(same.parts.length, 2, "接过的不再接");
  assert.equal(turnSegNo(c2, "x2"), 2);
  const next = turnApply(turnCarry(c2), { op: "append", parts: [{ type: "markdown", text: "c" }], ids: ["x3"] }, head, 5);
  assert.equal(turnSegNo(next, "x3"), 3, "下一张接着上一张的段号");
  const ring = new TurnRing();
  const ev = { id: "e1" } as Envelope;
  const s1 = ring.add({ ev, turn: "e1", n: 1, src: "x1", text: "a" }, 1000);
  const s2 = ring.add({ ev, turn: "e1", n: 2, src: "x2", text: "b" }, 1000);
  assert.ok(s2.tid > s1.tid, "同一毫秒也单调");
  assert.deepEqual(ring.since(s1.tid, 1000).map((x) => x.n), [2]);
  assert.equal(ring.at(0, 1000), s2.tid);
  const card: MsgCard = { state: "going", parts: [] };
  assert.equal(turnSegNo(card, "x"), 0);
});
