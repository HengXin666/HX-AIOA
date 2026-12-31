import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_BRIDGE_TIMEOUT_MS, ctxMention, type CloudMessage, type CtxGrantTarget, type Envelope, type EventInput, type MsgCard, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { hmac } from "../src/auth";
import { TIMER_BRIDGE, bridgeSeed, fireBridge, preWatchBridge, type BridgeWatch } from "../src/cloud-agent/bridge-watch";
import { normalizeMessage } from "../src/cloud-agent/render";
import { WatchStore } from "../src/cloud-agent/watch";
import { bridge as bridgeHook, handleCloudAgentHook, resetDeliveries } from "../src/cloud-agent/webhook";
import { CtxService } from "../src/ctx/service";
import type { GrantPoints } from "../src/ctx/grant-points";
import { FileStore } from "../src/files/store";
import { ApiFail } from "../src/http";
import { WATCH_ASPECTS } from "../src/hxoa/push";
import { SenderStore } from "../src/senders";
import { Timers } from "../src/timers";
import { OWNER_UID, chatCore } from "./chat-core";
import { memSql } from "./sql";
import { forwarded } from "./bridge-wait";

// Workers 才有 timingSafeEqual, 测试里补一个
const subtle = crypto.subtle as SubtleCrypto & { timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean };
subtle.timingSafeEqual ??= (a, b) => Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) === 0;

// #1407: 桥接回合交给账号在线的 VPS hxoad 盯 BotArk 会话, 有变化才经签名回调叫醒; CF 每回合只留一个 31 分钟的兜底闹钟。harness 同 bridge-zero-1367
const WS = "w:team", G1 = "1001", ISSUER = "u_in", PEER = "u_two";
const BASE = "https://cloud.test";
const HOOK_URL = "https://aioa.test/api/v1/cloud-agent/hook/gw";
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
const proj: Project = { id: "j:a", workspace: WS, name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 };
const SENT = { messageId: "m1", agentId: "a1", accountId: "acc", projectId: "p1", text: "转发" };
// bridge-zero-1367 第一例量得 (改前同一回合): 20 轮 60 秒轮询各设 1 次闹钟, 开张 2 次
const BEFORE = { setAlarm: 22, fires: 21 };
const TEXTS = ["段0", ...[1, 3, 5, 7, 9, 11, 13, 15].map((i) => `段${i}`)];

type WatchIn = GrantPoints["cloud-agent.bridge.watch"]["in"];
type Vps = (x: WatchIn) => { by?: string } | null;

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

type Env = { sql: SqlStorage; storage: ReturnType<typeof doStorage>; msgs: CloudMessage[]; raw: Record<string, unknown>[]; fetched: number; handed: WatchIn[]; fires: number; idle: number };

// vps: 切点 cloud-agent.bridge.watch 上的一层 (null = 交给下一层, 即 VPS 离线)
function instance(env: Env, vps: Vps) {
  const t = chatCore([ISSUER, PEER], env.sql);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const files = new FileStore(t.sql, { put: async (_: string, b: Uint8Array) => ({ size: b.byteLength }) } as never, undefined);
  const gateway = { plugin: "test", run: async (x: { projectId?: string }) => ({ accountId: "acc", projectId: x.projectId, messageId: "m1" }) };
  const watch = { plugin: "hxoa", run: async (x: WatchIn, next: () => Promise<{ by?: string }>) => (env.handed.push(x), vps(x) ?? next()) };
  const timers = new Timers(env.storage.storage);
  timers.declareSoft([TIMER_BRIDGE]);
  const store = new WatchStore<BridgeWatch>(() => bridgeSeed(ctx.store.openTurns(), () => ({ uid: ISSUER, agentId: "a1", accountId: "acc", projectId: "p1" })));
  const pctx = { core: () => t.core, timers } as never;
  const svc = {
    uid: ISSUER,
    messages: async () => (env.fetched++, env.msgs),
    direct: async () => ({ base: BASE, token: "tk" }),
    hookSecrets: async () => ({ hookId: "hk", secrets: ["sec"], url: HOOK_URL }),
    sentOf: () => undefined,
    runs: () => [],
    finishRun: () => undefined,
    fetch: async () => new Response(new Uint8Array(4), { status: 200, headers: { "content-type": "image/png" } }),
  };
  const hub = { bridges: store, ctx: pctx, ownerOf: () => ISSUER, of: () => svc };
  Object.assign(t.core, { ctx, files, config: { settings: async () => ({}) }, l2a: { on: () => true, get: () => hub, aspects: (p: string) => (p === "agent.session.send" ? [gateway] : p === "cloud-agent.bridge.watch" ? [watch] : []) } });
  Object.assign(t.core.pipeline, { senders: new SenderStore(t.sql), timers: { set: async () => undefined }, files });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  // 闹钟早于需要时 (#1961 往后推的不改写) 那次醒来没有到期的, 记作白醒, 接着等下一次
  const alarm = async (): Promise<number> => {
    const now = env.storage.alarm()!;
    env.storage.fired();
    let ran = false;
    await at(now, () => timers.drain(now, async (name) => ((ran = true), name === TIMER_BRIDGE ? fireBridge(() => svc as never, store, pctx, now) : undefined)));
    if (!ran && env.storage.alarm() !== null) return env.idle++, alarm();
    env.fires++;
    return now;
  };
  // 网关的首条回调 (同 1367)
  const hook = (now: number) => at(now, () => bridgeHook(svc as never, hub as never, t.core as never, "gw", { type: "message.completed", replyTo: "m1", botId: "a1", status: "done" }, SENT));
  // hxoad 的回调: 走真入口 (验签, 去重, 回应 watching), 请求体 = 交接的 body + id / createdAt / via
  let n = 0;
  const post = async (now: number, extra: Record<string, unknown> = {}) => {
    const raw = JSON.stringify({ ...env.handed.at(-1)!.body, id: `d${++n}`, createdAt: Math.floor(now / 1000), via: "hxoad", ...extra });
    const ts = Math.floor(now / 1000);
    const headers = { "X-Webhook-Id": "hk", "X-Webhook-Timestamp": String(ts), "X-Webhook-Delivery": `dv${n}`, "X-Webhook-Signature": `sha256=${await hmac("sec", `${ts}.${raw}`)}` };
    const res = await at(now, () => handleCloudAgentHook(t.core as never, new Request(HOOK_URL, { method: "POST", body: raw, headers }), "gw"));
    return (await res.json()) as { ok: boolean; watching?: boolean };
  };
  return { ...t, ctx, store, pctx, alarm, hook, post };
}

async function begin(env: Env, vps: Vps) {
  resetDeliveries();
  const a = instance(env, vps);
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

const fresh = (): Env => ({ sql: memSql(), storage: doStorage(), msgs: [], raw: [], fetched: 0, handed: [], fires: 0, idle: 0 });
const add = (env: Env, id: string, role: "user" | "assistant", raw: Record<string, unknown>) => {
  const m = { id, role, createdAt: env.msgs.length + 1, ...raw };
  env.raw.push(m);
  env.msgs.push(normalizeMessage(m, { gateway: "gw", base: BASE, accountId: "acc" }));
};
const cards = async (x: ReturnType<typeof instance>, hark: string) => (await x.core.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50)).filter((e: Envelope) => e.source?.id === `ctx:${hark}` && e.kind === "event" && !!e.data.card);
const cardOf = (ev: Envelope | undefined): MsgCard => (ev?.kind === "event" ? ev.data.card! : ({ state: "going", parts: [] } as MsgCard));
const texts = (c: MsgCard) => c.parts.flatMap((p) => (p.type === "markdown" ? [p.text] : []));
const onC1: Vps = () => ({ by: "c1" });
const pre = (a: ReturnType<typeof instance>, now: number) => at(now, () => preWatchBridge(a.store, a.pctx, { uid: ISSUER, gateway: "gw", mid: "m1", agentId: "a1", accountId: "acc", projectId: "p1" }));
const measured = { offline: { setAlarm: 0, fires: 0 } };

test("VPS 离线 (切面交给下一层, core 不接): 同 1367 一回合, 20 轮 60 秒轮询, setAlarm 20 + 开张 ≤ 2", async () => {
  const env = fresh();
  const { a, hark } = await begin(env, () => null);
  const T0 = Date.now();
  await pre(a, T0 + 100);
  add(env, "m1", "user", { text: "转发" });
  add(env, "r1", "assistant", { text: "段0" });
  await a.hook(T0 + 30_000);
  assert.equal(env.handed.length, 1, "试过交接");
  assert.equal(a.store.list()[0]?.vps, undefined, "没人接: 留在轮询");
  const opened = env.storage.n.setAlarm;
  for (let i = 1; i <= 20; i++) {
    if (i % 2 === 1 && i <= 15) add(env, `r${i + 1}`, "assistant", { text: `段${i}` });
    await a.alarm();
  }
  assert.equal(env.storage.n.setAlarm - opened, 20, "每轮一次");
  assert.ok(opened <= 2);
  add(env, "u2", "user", { text: "下一句" });
  await a.alarm();
  assert.equal(env.storage.n.kv, 0);
  assert.equal(cardOf((await cards(a, hark))[0]).state, "done");
  assert.deepEqual(texts(cardOf((await cards(a, hark))[0])), TEXTS);
  measured.offline = { setAlarm: env.storage.n.setAlarm, fires: env.fires };
});

test("老网关 + VPS 在线: 交接 → 首条回调 → 8 次 hxoad 回调接上 8 段 → 下一句落定; 一回合 setAlarm ≤ 2, 闹钟 0 次, 收尾回应 watching:false", async () => {
  const env = fresh();
  const { a, hark } = await begin(env, onC1);
  const T0 = Date.now();
  await pre(a, T0 + 100);
  add(env, "m1", "user", { text: "转发" });
  add(env, "r1", "assistant", { text: "段0" });
  const T1 = T0 + 30_000;
  await a.hook(T1);
  assert.equal(env.handed.length, 1);
  assert.deepEqual(env.handed[0], {
    uid: ISSUER,
    id: "gw:m1",
    url: `${BASE}/api/v1/accounts/acc/projects/p1/messages?limit=50`,
    token: "tk",
    until: T1 + 6 * 60 * 60_000,
    hook: { url: HOOK_URL, id: "hk", secret: "sec" },
    body: { type: "message.completed", replyTo: "m1", botId: "a1", accountId: "acc", projectId: "p1", status: "done", final: false },
  });
  const w = a.store.list()[0]!;
  assert.equal(w.vps, "c1");
  assert.equal(w.vpsUntil, T1 + CTX_BRIDGE_TIMEOUT_MS);
  assert.ok(env.storage.alarm()! <= T1 + CTX_BRIDGE_TIMEOUT_MS, "闹钟不晚于 31 分钟兜底 (开工确认那次往后推不改写, #1961)");
  const opened = env.storage.n.setAlarm;
  for (let i = 1; i <= 8; i++) {
    add(env, `r${i + 1}`, "assistant", { text: `段${2 * i - 1}` });
    const r = await a.post(T1 + i * 120_000);
    assert.deepEqual(r, { ok: true }, `第 ${i} 次回调: 还在盯`);
    assert.deepEqual(texts(cardOf((await cards(a, hark))[0])).length, i + 1, "当场接上");
  }
  assert.equal(env.storage.n.setAlarm, opened, "回调接段不挪闹钟");
  add(env, "u2", "user", { text: "下一句" });
  const last = await a.post(T1 + 9 * 120_000);
  assert.deepEqual(last, { ok: true, watching: false }, "回合停了告诉 hxoad 不用再盯");
  assert.equal(a.store.list().length, 0);
  assert.equal(env.fires, 0, "闹钟一次没响");
  assert.ok(env.storage.n.setAlarm <= 2, `一回合 setAlarm ${env.storage.n.setAlarm}`);
  assert.equal(env.storage.n.kv, 0);
  assert.equal(a.ctx.store.bridgeByMid("gw", "m1")?.state, "replied");
  const done = await cards(a, hark);
  assert.equal(done.length, 1);
  assert.equal(cardOf(done[0]).state, "done");
  assert.deepEqual(texts(cardOf(done[0])), TEXTS, "卡与 1367 轮询的一致");
  const before = measured.offline.setAlarm || BEFORE.setAlarm;
  console.log(`# 量化 #1407: 一回合 8 段回复 setAlarm 改前 ${before} 次 (闹钟响 ${measured.offline.fires || BEFORE.fires} 次) → 改后 ${env.storage.n.setAlarm} 次 (闹钟响 ${env.fires} 次, deleteAlarm ${env.storage.n.deleteAlarm}); hxoad 回调 9 次 定时 KV ${env.storage.n.kv}`);
});

test("#1427 hxoad 回调带会话正文: 8 次回调接上 8 段, 取 BotArk 会话 0 次; 不带正文 (旧 hxoad) 每次照旧取 1 次", async () => {
  for (const carry of [true, false]) {
    const env = fresh();
    const { a, hark } = await begin(env, onC1);
    const T0 = Date.now();
    await pre(a, T0 + 100);
    add(env, "m1", "user", { text: "转发" });
    add(env, "r1", "assistant", { text: "段0" });
    const T1 = T0 + 30_000;
    await a.hook(T1);
    const before = env.fetched;
    for (let i = 1; i <= 8; i++) {
      add(env, `r${i + 1}`, "assistant", { text: `段${2 * i - 1}` });
      assert.deepEqual(await a.post(T1 + i * 120_000, carry ? { messages: structuredClone(env.raw) } : {}), { ok: true });
      assert.equal(texts(cardOf((await cards(a, hark))[0])).length, i + 1, "当场接上");
    }
    add(env, "u2", "user", { text: "下一句" });
    assert.deepEqual(await a.post(T1 + 9 * 120_000, carry ? { messages: structuredClone(env.raw) } : {}), { ok: true, watching: false });
    assert.equal(cardOf((await cards(a, hark))[0]).state, "done");
    assert.deepEqual(texts(cardOf((await cards(a, hark))[0])), TEXTS, "卡与出网取的一致");
    const n = env.fetched - before;
    if (carry) assert.equal(n, 0, "带正文: hxoad 回调取会话 0 次");
    else assert.ok(n >= 9, `不带正文: 每次回调照旧取 (${n} 次)`);
    console.log(`# 量化 #1427: 一回合 9 次 hxoad 回调, ${carry ? "带正文" : "不带正文 (改前)"} 取 BotArk 会话 ${n} 次`);
  }
});

test("#1427 hxoad 报 lost 时不认带来的正文, 超上限的数组也不认, 照旧取", async () => {
  const env = fresh();
  const { a } = await begin(env, onC1);
  const T0 = Date.now();
  await pre(a, T0 + 100);
  add(env, "m1", "user", { text: "转发" });
  add(env, "r1", "assistant", { text: "段0" });
  await a.hook(T0 + 30_000);
  add(env, "r2", "assistant", { text: "段1" });
  const big = Array.from({ length: 201 }, (_, i) => ({ id: `x${i}`, role: "assistant", text: "x" }));
  let before = env.fetched;
  await a.post(T0 + 60_000, { messages: big });
  assert.equal(env.fetched - before, 1, "超 200 条不认, 出网取");
  add(env, "r3", "assistant", { text: "段2" });
  before = env.fetched;
  await a.post(T0 + 90_000, { watch: "lost", messages: structuredClone(env.raw) });
  assert.equal(a.store.list()[0]?.vps, undefined, "lost 后回到轮询");
});

test("hxoad 报 lost: 回到 60 秒轮询马上取, 之后由闹钟接完落定", async () => {
  const env = fresh();
  const { a, hark } = await begin(env, onC1);
  const T0 = Date.now();
  await pre(a, T0 + 100);
  add(env, "m1", "user", { text: "转发" });
  add(env, "r1", "assistant", { text: "段0" });
  await a.hook(T0 + 30_000);
  add(env, "r2", "assistant", { text: "段1" });
  await a.post(T0 + 60_000);
  add(env, "r3", "assistant", { text: "段2" });
  const r = await a.post(T0 + 90_000, { watch: "lost" });
  assert.equal(r.ok, true);
  const w = a.store.list()[0]!;
  assert.equal(w.vps, undefined, "不再算 hxoad 盯着");
  assert.equal(w.push, undefined, "hxoad 回调不当成网关逐条回调");
  assert.equal(env.storage.alarm(), T0 + 90_000, "马上取");
  await a.alarm();
  assert.deepEqual(texts(cardOf((await cards(a, hark))[0])), ["段0", "段1", "段2"]);
  assert.equal(env.storage.alarm(), T0 + 90_000 + 60_000, "回到老网关 60 秒节奏");
  add(env, "u2", "user", { text: "下一句" });
  await a.alarm();
  assert.equal(cardOf((await cards(a, hark))[0]).state, "done");
  assert.equal(a.store.list().length, 0);
});

test("31 分钟兜底: 一直没有 hxoad 回调, 到点取一轮; 还没盯完再续 31 分钟, 30 分钟没新回复落定", async () => {
  const env = fresh();
  const { a, hark } = await begin(env, onC1);
  const T0 = Date.now();
  await pre(a, T0 + 100);
  add(env, "m1", "user", { text: "转发" });
  add(env, "r1", "assistant", { text: "段0" });
  const T1 = T0 + 30_000;
  await a.hook(T1);
  const opened = env.storage.n.setAlarm;
  add(env, "r2", "assistant", { text: "段1" });
  assert.equal(await a.alarm(), T1 + CTX_BRIDGE_TIMEOUT_MS);
  assert.deepEqual(texts(cardOf((await cards(a, hark))[0])), ["段0", "段1"], "兜底取到新回复");
  assert.equal(env.storage.alarm(), T1 + 2 * CTX_BRIDGE_TIMEOUT_MS, "还没盯完再续 31 分钟");
  assert.equal(env.storage.n.setAlarm - opened, 1 + env.idle, "续一次只设一次 (开工确认那次白醒对齐一次)");
  assert.equal(a.store.list()[0]?.vps, "c1");
  await a.alarm();
  assert.equal(cardOf((await cards(a, hark))[0]).state, "done", "30 分钟没新回复落定");
  assert.equal(env.fires, 2);
});

test("hxoa 切面: 只交给推送开着且在线的接入, 老版本 404 换下一台, 都不行交给下一层", async () => {
  const tried: string[] = [];
  const push: Record<string, { u: string; state: string }> = { c0: { u: ISSUER, state: "off" }, c1: { u: ISSUER, state: "on" }, c2: { u: ISSUER, state: "on" }, c3: { u: ISSUER, state: "on" }, c4: { u: "other", state: "on" } };
  const online = new Set(["c0", "c2", "c3", "c4"]);
  let ok = new Set(["c3"]);
  const svc = {
    bases: () => ["c0", "c1", "c4", "c2", "c3"].map((id) => ({ id, name: id, base: "" })),
    watchTurn: async (id: string, body: unknown) => {
      tried.push(id);
      assert.equal((body as { uid?: string }).uid, undefined, "交给 hxoad 的不带账号");
      if (!ok.has(id)) throw new ApiFail(404, "hxoa", "hxoa 404: not found");
    },
  };
  const hub = { of: () => svc, push: { get: (c: string) => push[c] ?? null }, live: { presence: (c: string) => (online.has(c) ? "online" : "offline") } };
  const input: WatchIn = { uid: ISSUER, id: "gw:m1", url: "u", token: "t", until: 1, hook: { url: "h", id: "i", secret: "s" }, body: {} };
  const advice = WATCH_ASPECTS["cloud-agent.bridge.watch"]!;
  const run = () => advice(hub as never, { point: "cloud-agent.bridge.watch", input }, async () => ({}), {} as never);
  assert.deepEqual(await run(), { by: "c3" });
  assert.deepEqual(tried, ["c2", "c3"], "推送关着, 离线, 别的账号的都跳过; 404 换下一台");
  ok = new Set();
  tried.length = 0;
  assert.deepEqual(await run(), {}, "都不行交给下一层");
  assert.deepEqual(tried, ["c2", "c3"]);
});

test("#1974 兜底按 hxoad 最后回音顺延: 20 分钟时回调一次, 31 分钟那次不醒; 之后没回音, 回音后 31 分钟照旧兜底取一轮", async () => {
  const env = fresh();
  const { a, hark } = await begin(env, onC1);
  const T0 = Date.now();
  await pre(a, T0 + 100);
  add(env, "m1", "user", { text: "转发" });
  add(env, "r1", "assistant", { text: "段0" });
  const T1 = T0 + 30_000;
  await a.hook(T1);
  assert.equal(a.store.list()[0]?.vpsUntil, T1 + CTX_BRIDGE_TIMEOUT_MS);
  add(env, "r2", "assistant", { text: "段1" });
  const T2 = T1 + 20 * 60_000;
  assert.deepEqual(await a.post(T2), { ok: true });
  assert.equal(a.store.list()[0]?.vpsUntil, T2 + CTX_BRIDGE_TIMEOUT_MS, "顺延到回音后 31 分钟");
  add(env, "r3", "assistant", { text: "段2" });
  assert.equal(await a.alarm(), T2 + CTX_BRIDGE_TIMEOUT_MS, "31 分钟那次不醒 (至多白醒对齐), 兜底在回音后 31 分钟");
  assert.deepEqual(texts(cardOf((await cards(a, hark))[0])), ["段0", "段1", "段2"], "兜底照旧取到新回复");
  assert.equal(env.fires, 1);
});

test("#23111 冷行接回 hxoad 带会话的回调: 当场重建并重交, 不起闹钟, 不出网取", async () => {
  const env = fresh();
  const { a, hark } = await begin(env, onC1);
  const T0 = Date.now();
  await pre(a, T0 + 100);
  add(env, "m1", "user", { text: "转发" });
  add(env, "r1", "assistant", { text: "段0" });
  const T1 = T0 + 30_000;
  await a.hook(T1);
  const b = instance(env, onC1);
  add(env, "r2", "assistant", { text: "段1" });
  const T2 = T1 + 5 * 60_000;
  const fetched = env.fetched;
  const fires = env.fires;
  await b.post(T2, { messages: env.raw });
  const w = b.store.list()[0]!;
  assert.equal(w.cold, undefined, "冷行当场重建");
  assert.equal(w.vps, "c1", "重交给 hxoad");
  assert.equal(env.handed.length, 2);
  assert.deepEqual(texts(cardOf((await cards(b, hark))[0])), ["段0", "段1"], "用带来的会话接上");
  assert.equal(env.fetched, fetched, "不出网取会话");
  assert.equal(env.fires, fires);
  assert.equal(w.next, T2 + CTX_BRIDGE_TIMEOUT_MS, "只留兜底");
});

test("#1974 冷行接回 hxoad: 回收后 hxoad 回调叫醒一次重建卡并重交, 之后的回调当场接, 只留 31 分钟兜底; hxoad 离线照旧 60 秒轮询", async () => {
  for (const online of [true, false]) {
    const env = fresh();
    const { a, hark } = await begin(env, onC1);
    const T0 = Date.now();
    await pre(a, T0 + 100);
    add(env, "m1", "user", { text: "转发" });
    add(env, "r1", "assistant", { text: "段0" });
    const T1 = T0 + 30_000;
    await a.hook(T1);
    assert.equal(env.handed.length, 1);
    // DO 回收: 同一个库起新实例, 盯梢表从开着的回合推出冷行 (没有 vps)
    const b = instance(env, online ? onC1 : () => null);
    add(env, "r2", "assistant", { text: "段1" });
    const T2 = T1 + 5 * 60_000;
    await b.post(T2);
    assert.equal(b.store.list()[0]?.cold, true, "回调先叫醒一次 (冷行还没重建)");
    assert.equal(await b.alarm(), T2);
    assert.equal(env.handed.length, 2, "重建后重交一次");
    const w = b.store.list()[0]!;
    if (!online) {
      assert.equal(w.vps, undefined, "没人接: 留在轮询");
      assert.equal(env.storage.alarm(), T2 + 60_000);
      continue;
    }
    assert.equal(w.vps, "c1");
    assert.equal(w.vpsUntil, T2 + CTX_BRIDGE_TIMEOUT_MS);
    assert.equal(env.storage.alarm(), T2 + CTX_BRIDGE_TIMEOUT_MS, "只留兜底, 不再按节奏取");
    const fires = env.fires;
    add(env, "r3", "assistant", { text: "段2" });
    assert.deepEqual(await b.post(T2 + 60_000), { ok: true });
    assert.deepEqual(texts(cardOf((await cards(b, hark))[0])).slice(-1), ["段2"], "回调当场接上");
    add(env, "u2", "user", { text: "下一句" });
    assert.deepEqual(await b.post(T2 + 120_000), { ok: true, watching: false });
    assert.equal(env.fires, fires, "接回后闹钟一次没响");
    assert.equal(cardOf((await cards(b, hark))[0]).state, "done");
    assert.deepEqual(texts(cardOf((await cards(b, hark))[0])), ["段0", "段1", "段2"]);
  }
});
