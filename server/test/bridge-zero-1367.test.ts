import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_BRIDGE_START_MS, CTX_BRIDGE_TIMEOUT_MS, ctxMention, type CloudMessage, type CtxGrantTarget, type Envelope, type EventInput, type MsgCard, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { BRIDGE_POLL_MS, TIMER_BRIDGE, bridgeSeed, fireBridge, preWatchBridge, type BridgeWatch } from "../src/cloud-agent/bridge-watch";
import { normalizeMessage } from "../src/cloud-agent/render";
import { WatchStore } from "../src/cloud-agent/watch";
import { bridge as bridgeHook } from "../src/cloud-agent/webhook";
import { CtxService } from "../src/ctx/service";
import { FileStore } from "../src/files/store";
import { SenderStore } from "../src/senders";
import { Timers } from "../src/timers";
import { OWNER_UID, chatCore } from "./chat-core";
import { memSql } from "./sql";
import { meterWrites } from "./write-meter";
import { forwarded } from "./bridge-wait";

// #1367: 盯梢行, 游标, 排程只在 DO 内存; 闹钟是软定时 (不写定时表 KV), 一次闹钟只设一次; 实例回收后从开着的回合 (ctx_bridge) 与网关会话重建
const WS = "w:team", G1 = "1001", ISSUER = "u_in", PEER = "u_two";
const BASE = "https://cloud.test";
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
const proj: Project = { id: "j:a", workspace: WS, name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 };
const SENT = { messageId: "m1", agentId: "a1", accountId: "acc", projectId: "p1", text: "转发" };
// 改前 (main 3a1b8459) 同一路径量得: 每轮定时 KV 写 2 行 (takeDue 删 1, rearm 写 1), setAlarm 1 次; 盯梢表一回合 12 行
const BEFORE = { kvPerPoll: 2, alarmPerPoll: 1, watchPerTurn: 12 };

// DO 的持久部分: KV 与闹钟本体回收后还在, 计每类写
function doStorage() {
  const kv = new Map<string, unknown>();
  let alarm: number | null = null;
  const n = { kv: 0, setAlarm: 0, deleteAlarm: 0 };
  const storage = {
    get: async (k: string) => structuredClone(kv.get(k)),
    put: async (k: string, v: unknown) => void (n.kv++, kv.set(k, structuredClone(v))),
    delete: async (k: string) => void (n.kv++, kv.delete(k)),
    getAlarm: async () => alarm,
    setAlarm: async (t: number) => void (n.setAlarm++, (alarm = t)),
    deleteAlarm: async () => void (n.deleteAlarm++, (alarm = null)),
  } as unknown as DurableObjectStorage;
  return { storage, n, alarm: () => alarm, fired: () => void (alarm = null), kv };
}

async function at<T>(now: number, fn: () => Promise<T>): Promise<T> {
  const real = Date.now;
  Date.now = () => now;
  try {
    return await fn();
  } finally {
    Date.now = real;
  }
}

type Env = { sql: SqlStorage; storage: ReturnType<typeof doStorage>; msgs: CloudMessage[]; objs: Map<string, Uint8Array>; fetched: string[] };

// 一个 DO 实例: 同一个 sql 与 storage 再建一次就是回收后重新唤醒 (内存全丢: 卡的中间版, 盯梢行, 软定时)
function instance(env: Env, opt: { push?: boolean } = {}) {
  const t = chatCore([ISSUER, PEER], env.sql);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const bucket = { put: async (id: string, body: Uint8Array) => (env.objs.set(id, body), { size: body.byteLength }) };
  const files = new FileStore(t.sql, bucket as never, undefined);
  const gateway = { plugin: "test", run: async (x: { projectId?: string }) => ({ accountId: "acc", projectId: x.projectId, messageId: "m1" }) };
  Object.assign(t.core, { ctx, files, config: { settings: async () => ({}) }, l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : []) } });
  Object.assign(t.core.presence, { touch: () => undefined });
  Object.assign(t.core.pipeline, { senders: new SenderStore(t.sql), timers: { set: async () => undefined }, files });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  const timers = new Timers(env.storage.storage);
  timers.declareSoft([TIMER_BRIDGE]);
  const store = new WatchStore<BridgeWatch>(() => bridgeSeed(ctx.store.openTurns(), () => ({ uid: ISSUER, agentId: "a1", accountId: "acc", projectId: "p1", ...(opt.push ? { push: true } : {}) })));
  const pctx = { core: () => t.core, timers } as never;
  const svc = {
    uid: ISSUER,
    messages: async () => env.msgs,
    direct: async () => ({ base: BASE, token: "tk" }),
    fetch: async (url: string) => {
      env.fetched.push(new URL(url).searchParams.get("ref") ?? url);
      return new Response(new Uint8Array(4).fill(7), { status: 200, headers: { "content-type": "image/png", "content-length": "4" } });
    },
  };
  // Hub.alarm: 取出到期 (含没报到的软定时) 逐个跑, 处理完只设一次闹钟
  const alarm = async () => {
    const now = env.storage.alarm()!;
    env.storage.fired();
    await at(now, () => timers.drain(now, async (name) => (name === TIMER_BRIDGE ? fireBridge(() => svc as never, store, pctx, now) : undefined)));
    return now;
  };
  const hook = (now: number, final?: boolean) => at(now, () => bridgeHook(svc as never, { bridges: store, ctx: pctx } as never, t.core as never, "gw", { type: "message.completed", replyTo: "m1", botId: "a1", status: "done", ...(final === undefined ? {} : { final }) }, SENT));
  return { ...t, ctx, store, pctx, timers, alarm, hook, svc };
}

async function begin(env: Env, opt: { push?: boolean } = {}) {
  const a = instance(env, opt);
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

const fresh = (): Env => ({ sql: memSql(), storage: doStorage(), msgs: [], objs: new Map(), fetched: [] });
const add = (env: Env, id: string, role: "user" | "assistant", raw: Record<string, unknown>) => env.msgs.push(normalizeMessage({ id, role, createdAt: env.msgs.length + 1, ...raw }, { gateway: "gw", base: BASE, accountId: "acc" }));
const cards = async (x: ReturnType<typeof instance>, hark: string) => (await x.core.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50)).filter((e: Envelope) => e.source?.id === `ctx:${hark}` && e.kind === "event" && !!e.data.card);
const cardOf = (ev: Envelope | undefined): MsgCard => (ev?.kind === "event" ? ev.data.card! : ({ state: "going", parts: [] } as MsgCard));
// 正文段与附件说明 (带附件的一段正文写成图的说明)
const texts = (c: MsgCard) => c.parts.flatMap((p) => (p.type === "markdown" ? [p.text] : p.type === "media" ? p.media.flatMap((m) => (m.caption ? [m.caption] : [])) : []));
const watchTables = (sql: SqlStorage) => sql.exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'p_%bridge%'").toArray().map((r) => r.name);

test("老网关一回合 (预盯梢 → 回调 → 20 轮 60 秒轮询 8 段回复 → 下一句落定): 盯梢表与定时表 KV 零写, setAlarm 每轮 1 次", async () => {
  const env = fresh();
  const { a, hark } = await begin(env);
  const w = meterWrites(env.sql);
  const T0 = Date.now();
  await at(T0 + 100, () => preWatchBridge(a.store, a.pctx, { uid: ISSUER, gateway: "gw", mid: "m1", agentId: "a1", accountId: "acc", projectId: "p1" }));
  add(env, "m1", "user", { text: "转发" });
  add(env, "r1", "assistant", { text: "段0" });
  await a.hook(T0 + 30_000);
  const opened = { ...env.storage.n };
  const POLLS = 20;
  for (let i = 1; i <= POLLS; i++) {
    if (i % 2 === 1 && i <= 15) add(env, `r${i + 1}`, "assistant", { text: `段${i}` });
    await a.alarm();
  }
  const polled = { kv: env.storage.n.kv - opened.kv, setAlarm: env.storage.n.setAlarm - opened.setAlarm };
  add(env, "u2", "user", { text: "下一句" });
  await a.alarm();
  assert.equal(env.storage.n.kv, 0, `定时表 KV 一行不写 (改前每轮 ${BEFORE.kvPerPoll} 行, ${POLLS} 轮 ${BEFORE.kvPerPoll * POLLS} 行)`);
  assert.equal(polled.kv, 0);
  assert.equal(polled.setAlarm, POLLS, `每轮只设一次闹钟 (改前每轮 ${BEFORE.alarmPerPoll} 次)`);
  assert.ok(opened.setAlarm <= 2, `预盯梢与回调各最多 1 次 (实际 ${opened.setAlarm})`);
  assert.equal(env.storage.n.deleteAlarm, 0, "闹钟响过就没了, 收尾不用删");
  assert.deepEqual(watchTables(env.sql), [], "没有盯梢表");
  assert.deepEqual(Object.keys(w.by).filter((k) => /bridge|timer/.test(k) && k !== "ctx_bridge"), [], `盯梢写零 (改前一回合 ${BEFORE.watchPerTurn} 行, 按表 ${JSON.stringify(w.by)})`);
  assert.equal(a.ctx.store.bridgeByMid("gw", "m1")?.state, "replied");
  const done = await cards(a, hark);
  assert.equal(done.length, 1);
  assert.equal(cardOf(done[0]).state, "done");
  assert.deepEqual(texts(cardOf(done[0])), ["段0", ...[1, 3, 5, 7, 9, 11, 13, 15].map((i) => `段${i}`)]);
  console.log(`# 量化 #1367: 改后 ${POLLS} 轮 定时 KV ${polled.kv} 行, setAlarm ${polled.setAlarm} 次; 开张 setAlarm ${opened.setAlarm}; 一回合 KV ${env.storage.n.kv} 盯梢表 0`);
});

test("半途回收 (闹钟到点在新实例): 软定时探一次, 按开着的回合推出盯梢行, 卡按会话重画, 接着只接新的不重复; 附件不重复存", async () => {
  const env = fresh();
  const { a, hark } = await begin(env);
  const T0 = Date.now();
  await at(T0, () => preWatchBridge(a.store, a.pctx, { uid: ISSUER, gateway: "gw", mid: "m1", agentId: "a1", accountId: "acc", projectId: "p1" }));
  add(env, "m1", "user", { text: "转发" });
  add(env, "r1", "assistant", { text: "第一段" });
  await a.hook(T0 + 1000);
  add(env, "r2", "assistant", { text: "第二段", media: [{ kind: "image", path: "harkatt://a/img1.png", name: "img1.png", mimeType: "image/png" }] });
  await a.alarm();
  assert.deepEqual(texts(cardOf((await cards(a, hark))[0])), ["第一段", "第二段"], "回收前在内存里接上了");
  assert.equal(env.objs.size, 1, "附件存了一份");
  // 回收: 内存全丢 (盯梢行, 游标, 软定时, 卡的中间版), 库与闹钟本体还在
  const b = instance(env);
  assert.deepEqual(texts(cardOf((await cards(b, hark))[0])), ["第一段"], "库里只有开张那版");
  add(env, "r3", "assistant", { text: "第三段" });
  const kvBefore = env.storage.n.kv;
  const now = await b.alarm();
  assert.ok(now > T0, "回收后闹钟照常触发");
  assert.deepEqual(texts(cardOf((await cards(b, hark))[0])), ["第一段", "第二段", "第三段"], "新实例接着续: 重画已写完的, 再接新的, 不重复");
  assert.equal(env.objs.size, 1, "重建按定死的文件 id 找回附件, 不再存一份");
  add(env, "r4", "assistant", { text: "第四段" });
  await b.alarm();
  assert.deepEqual(texts(cardOf((await cards(b, hark))[0])), ["第一段", "第二段", "第三段", "第四段"], "之后照常只接新的");
  // 再回收一次, 这回由下一条用户消息落定
  const c = instance(env);
  add(env, "u2", "user", { text: "下一句" });
  await c.alarm();
  assert.equal(env.storage.n.kv, kvBefore, "回收前后都不写定时表 KV");
  const done = await cards(c, hark);
  assert.equal(done.length, 1);
  assert.equal(cardOf(done[0]).state, "done");
  assert.deepEqual(texts(cardOf(done[0])), ["第一段", "第二段", "第三段", "第四段"], "落定的卡回复齐全不重复");
  assert.equal(env.objs.size, 1);
  assert.equal(c.ctx.store.bridgeByMid("gw", "m1")?.state, "replied");
  assert.equal(c.store.list().length, 0, "停了");
});

test("半途回收 (逐条回调的网关): 下一次回调在新实例里先推出盯梢行再叫醒, 接着续不重复, final 落定", async () => {
  const env = fresh();
  const { a, hark } = await begin(env, { push: true });
  const T0 = Date.now();
  await at(T0, () => preWatchBridge(a.store, a.pctx, { uid: ISSUER, gateway: "gw", mid: "m1", agentId: "a1", accountId: "acc", projectId: "p1" }));
  add(env, "m1", "user", { text: "转发" });
  add(env, "r1", "assistant", { text: "一" });
  await a.hook(T0 + 1000, false);
  add(env, "r2", "assistant", { text: "二" });
  await a.hook(T0 + 2000, false);
  await a.alarm();
  assert.deepEqual(texts(cardOf((await cards(a, hark))[0])), ["一", "二"]);
  const b = instance(env, { push: true });
  add(env, "r3", "assistant", { text: "三", createdAt: T0 + 59_000 });
  await b.hook(T0 + 60_000, false);
  assert.ok(env.storage.alarm()! <= T0 + 60_000, "回调叫醒: 闹钟马上到");
  await b.alarm();
  assert.deepEqual(texts(cardOf((await cards(b, hark))[0])), ["一", "二", "三"], "接着续, 不重复");
  assert.equal(b.store.list()[0]?.push, true, "逐条回调的网关按 5 分钟兜底, 不按 60 秒轮询");
  // 最近回复时间按会话里那条的时间重建 (库里的最多晚 10 分钟落一次), 安静 2 分钟才按上游不在跑落定
  assert.equal(env.storage.alarm()!, T0 + 59_000 + 2 * 60_000, "下一次按逐条回调网关的安静 2 分钟, 不是 60 秒轮询");
  add(env, "r4", "assistant", { text: "四", createdAt: T0 + 89_000 });
  await b.hook(T0 + 90_000, true);
  await b.alarm();
  const done = await cards(b, hark);
  assert.equal(cardOf(done[0]).state, "done");
  assert.deepEqual(texts(cardOf(done[0])), ["一", "二", "三", "四"]);
  assert.equal(env.storage.n.kv, 0);
});

test("回收后推盯梢行 (bridgeSeed): 等回调的到点同改前 (期限前 30 秒问一次), 开工确认截止过了按已开工; 盯梢中的一回合推成冷行马上取", () => {
  const NOW = 1_800_000_000_000;
  const row = (x: Record<string, unknown>) => ({ gid: "g1", seq: 1, room: "r1", gateway: "gw", mid: "m1", state: "forwarded", reason: "", at: NOW - 60_000, done: 0, turn: "", ...x }) as never;
  const o = () => ({ uid: ISSUER, agentId: "a1" });
  const [early] = bridgeSeed([row({})], o, NOW);
  assert.equal(early!.pre, true);
  assert.equal(early!.start, NOW - 60_000 + CTX_BRIDGE_START_MS, "开工确认截止还没到就带上");
  assert.equal(early!.next, early!.start);
  const [late] = bridgeSeed([row({ at: NOW - 10 * 60_000, done: NOW - 4 * 60_000 })], o, NOW);
  assert.equal(late!.start, undefined);
  assert.equal(late!.acked, true, "截止过了还在等回调 = 已开工, 超时原因写开工后没动静 (同改前)");
  assert.equal(late!.next, NOW - 4 * 60_000 + CTX_BRIDGE_TIMEOUT_MS - 30_000, "期限按库里最近一次续等算, 前 30 秒问一次");
  const turn = bridgeSeed([row({ seq: 1, mid: "m0", state: "watching", turn: "m1", done: NOW - 5000 }), row({ seq: 2, mid: "m1", state: "watching", turn: "m1", done: NOW - 3000 }), row({ seq: 3, mid: "", state: "queued" })], o, NOW);
  assert.equal(turn.length, 1, "同一回合一行, 排队的不推");
  assert.deepEqual({ id: turn[0]!.id, mid: turn[0]!.mid, cold: turn[0]!.cold, next: turn[0]!.next, seen: turn[0]!.seen }, { id: "gw:m1", mid: "m1", cold: true, next: NOW, seen: NOW - 3000 });
  assert.deepEqual(bridgeSeed([row({})], () => null, NOW), [], "不是本插件的接入不推");
});

test("31 分钟期限照常落定: 回调一直不来, 中途回收, 到点结果与不回收一致", async () => {
  const run = async (evict: boolean) => {
    const env = fresh();
    const { a } = await begin(env);
    const T0 = Date.now();
    await at(T0, () => preWatchBridge(a.store, a.pctx, { uid: ISSUER, gateway: "gw", mid: "m1", agentId: "a1", accountId: "acc", projectId: "p1" }));
    // 开工确认时上游在跑, 之后上游没了也一直没回调
    add(env, "m1", "user", { text: "转发" });
    add(env, "x1", "assistant", { text: "", jobStatus: "running" });
    let x = a;
    const seen: number[] = [];
    for (let i = 0; i < 6 && x.ctx.store.bridgeByMid("gw", "m1")?.state === "forwarded"; i++) {
      seen.push((await x.alarm()) - T0);
      if (i === 0) env.msgs.pop();
      if (evict) x = instance(env);
    }
    const b = x.ctx.store.bridgeByMid("gw", "m1")!;
    return { seen, state: b.state, reason: b.reason, kv: env.storage.n.kv };
  };
  const plain = await run(false);
  const evicted = await run(true);
  assert.equal(plain.state, "failed");
  assert.deepEqual(evicted, plain, "回收不改变何时问会话, 何时落定与原因");
  assert.ok(plain.seen.at(-1)! >= CTX_BRIDGE_START_MS + CTX_BRIDGE_TIMEOUT_MS, "从开工确认续等的 31 分钟期限后才落定");
  assert.equal(evicted.kv, 0);
});

test("冷实例里别的持久定时只许把闹钟提前不许推后, 软定时报到后照常取最早", async () => {
  const s = doStorage();
  await s.storage.setAlarm(1000);
  const t = new Timers(s.storage);
  t.declareSoft([TIMER_BRIDGE]);
  await t.set("other", 5000);
  assert.equal(s.alarm(), 1000, "盯梢还没报到: 不推后");
  await t.set(TIMER_BRIDGE, 3000);
  assert.equal(s.alarm(), 1000, "报到后最早是 3000: 闹钟早了只会白醒, 先不推后 (#1961)");
  await t.settle(0);
  assert.equal(s.alarm(), 3000, "请求收尾 settle 在旧闹钟快到时对齐到最早");
  assert.equal(s.n.kv, 1, "只有持久定时写了 KV");
  await t.set(TIMER_BRIDGE, 3000);
  assert.equal(s.n.setAlarm, 2, "没变不重设");
  s.fired();
  const got: string[] = [];
  await t.drain(3000, async (n) => void got.push(n));
  assert.deepEqual(got, [TIMER_BRIDGE]);
  assert.equal(s.alarm(), 5000);
  // 新实例: 软定时没报到, 闹钟到点时交出去探一次
  const t2 = new Timers(s.storage);
  t2.declareSoft([TIMER_BRIDGE]);
  s.fired();
  const got2: string[] = [];
  await t2.drain(5000, async (n) => void got2.push(n));
  assert.deepEqual(got2.sort(), ["other", TIMER_BRIDGE].sort());
  assert.equal(s.alarm(), null, "都处理完, 没有要设的");
  assert.equal(BRIDGE_POLL_MS, 60_000);
});

