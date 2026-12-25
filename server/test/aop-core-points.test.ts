import assert from "node:assert/strict";
import { test } from "node:test";
import { FEATURED_PRODUCTS, MENTION_ALL, ctxMention, ctxSourceId, type CtxScope, type Envelope, type WebPushPayload } from "@hx-aioa/protocol";
import { aop, type ChainAspect } from "../src/aop/run";
import type { Core } from "../src/core";
import { CtxService } from "../src/ctx/service";
import { CTX_MENTION_ROUTES } from "../src/ctx/mention";
import { handleCtx } from "../src/ctx/route";
import { triggerFires } from "../src/ctx/trigger-fire";
import { CtxReader } from "../src/ctx/view";
import { agentGuiOf, pushOf } from "../src/agent-gui";
import { Pipeline, type PipelineExt } from "../src/pipeline";
import { removeMessage } from "../src/recall";
import { EventStore } from "../src/store";
import { BASE, OWNER_UID, call, chatCore, ownerWho } from "./chat-core";
import { memSql } from "./sql";

// 设计第 4 节核心切点 (#1168 第 2 块): 每个点空链时行为与改前一字不差, 插件切面能改结果或短路
const G1 = "1001";
const HUMAN = { id: "user:u_owner", name: "主人", type: "user" };
type Aspects = Record<string, ChainAspect[]>;
const hostOf = (core: Core, a: Aspects) => Object.assign(core, { l2a: { aspects: (p: string) => a[p] ?? [] } });
const kv = () => {
  const m = new Map<string, unknown>();
  return { get: async (k: string) => m.get(k), put: async (k: string, v: unknown) => void m.set(k, v), delete: async (k: string) => m.delete(k) } as unknown as DurableObjectStorage;
};

/** 只有流水线要的那几样: 真的 EventStore, 假的连接与设置; withCore 为假时不挂 core (等同改前的单测与没有插件宿主)。 */
function pipe(a: Aspects, withCore = true, ext?: Partial<PipelineExt>) {
  const store = new EventStore(memSql(), (fn) => fn());
  const storage = kv();
  const sockets = { deliverEv() {}, ownerHides: () => false, androidOnline: () => true };
  const config = { rules: async () => [], settings: async () => ({}), tz: async () => "Asia/Shanghai" };
  const timers = { set: async () => undefined };
  const p = new Pipeline({} as never, storage, store, config as never, {} as never, sockets as never, timers as never);
  const core = hostOf({ users: { get: () => null, ownerId: () => OWNER_UID } } as unknown as Core, a);
  if (withCore) p.core = () => core;
  if (ext) p.ext = { before: (ev) => ev, route: () => undefined, saved() {}, transport: async () => null, hasTransport: () => false, ...ext };
  const say = (text: string) => p.fromInput({ kind: "event", channel: G1, data: { title: text, severity: "normal" } } as never, { source: HUMAN, by: OWNER_UID } as never);
  return { p, store, storage, say };
}

test("message.beforeSave: 空链同改前 (旧 pipeline 照跑); 插件切面能改信封, 也能丢弃", async () => {
  const legacy = { before: (ev: Envelope) => (ev.kind === "event" ? { ...ev, data: { ...ev.data, title: `${ev.data.title}·旧` } } : ev) };
  const plain = await pipe({}, false, legacy).say("你好");
  const empty = await pipe({}, true, legacy).say("你好");
  assert.equal(empty.kind === "event" && empty.data.title, "你好·旧");
  assert.deepEqual([empty.seq, empty.route], [plain.seq, plain.route]);
  const edit: ChainAspect = { plugin: "x.mask", run: (x: { ev: Envelope }, next) => (next as (y: unknown) => { ev: Envelope })({ ...x, ev: x.ev.kind === "event" ? { ...x.ev, data: { ...x.ev.data, title: "***" } } : x.ev }) };
  const drop: ChainAspect = { plugin: "x.drop", mode: "around", writes: [{ field: "out.ev", set: true }], run: (x: { ev: Envelope }, next) => (x.ev.kind === "event" && x.ev.data.title.includes("丢") ? { ev: null } : next()) };
  const t = pipe({ "message.beforeSave": [edit, drop] }, true, legacy);
  const masked = await t.say("秘密");
  assert.equal(masked.kind === "event" && masked.data.title, "***·旧", "外层改的信封交给里面的旧 pipeline");
  const gone = await pipe({ "message.beforeSave": [drop] }).say("丢掉这条");
  assert.equal(gone.route?.action, "drop");
  assert.equal(gone.seq, 0, "丢弃的不入库");
});

test("push.decide: 空链路由同改前; 插件切面能把响改成不响, reason 追加一层", async () => {
  const before = await pipe({}, false).say("开会");
  const empty = await pipe({}).say("开会");
  assert.deepEqual(empty.route, before.route);
  const quiet: ChainAspect = { plugin: "x.hark", mode: "modify", writes: [{ field: "out.action", set: true }, { field: "out.channels", remove: true }], run: (_x, next) => ({ ...(next as () => Record<string, unknown>)(), action: "silent", channels: ["ws"], reason: "Hark 自定义推送" }) };
  const r = (await pipe({ "push.decide": [quiet] }).say("开会")).route!;
  assert.equal(r.action, "silent");
  assert.deepEqual(r.channels, ["ws"]);
  assert.match(r.reason ?? "", /x\.hark: Hark 自定义推送$/);
});

test("push.deliver: 空链同改前 (插件通道送到就不走厂商); 插件切面能改正文, 也能短路不推", async () => {
  const run = async (a: Aspects) => {
    const jobs: { body: string }[] = [];
    const t = pipe(a, true, { transport: async (job) => (jobs.push(job), true), hasTransport: () => true });
    const ev = t.store.put({ id: "e1", seq: 0, ts: 1, kind: "event", source: HUMAN, priority: "happening", route: { action: "push", channels: ["mipush", "ws"] }, data: { title: "部署挂了", severity: "normal" } } as Envelope);
    // 兜底状态在内存: 先排上这条 (安卓连着, 等 ack), 再直接到点
    await (t.p as unknown as { armFallback(seq: number): Promise<void> }).armFallback(ev.seq);
    await t.p.runFallback();
    return jobs.map((j) => j.body);
  };
  assert.deepEqual(await run({}), ["部署挂了"]);
  const rewrite: ChainAspect = { plugin: "x.text", mode: "around", writes: [{ field: "in.body", set: true }], run: (x: { body: string }, next) => (next as (y: unknown) => Promise<unknown>)({ ...x, body: `[值班] ${x.body}` }) };
  assert.deepEqual(await run({ "push.deliver": [rewrite] }), ["[值班] 部署挂了"]);
  const mute: ChainAspect = { plugin: "x.mute", mode: "around", run: async () => ({ via: [] }) };
  assert.deepEqual(await run({ "push.deliver": [mute] }), []);
});

/** 外接令牌夹具: 真的 CtxService 与流水线, 主人在 1001 群。 */
function ctxSetup(a: Aspects = {}) {
  const t = chatCore();
  const ctx = new CtxService(t.sql, null, () => t.core);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, files: { track: async () => undefined } });
  hostOf(t.core, a);
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  const grant = (scope: CtxScope = { kind: "room", channel: G1 }) => ctx.store.issue(OWNER_UID, { kind: "local", name: "Codex", scope, perms: ["read", "listen", "send"], ttlMs: 86_400_000 });
  const say = (text: string, mentions?: string[]) => t.core.pipeline.fromInput({ kind: "event", channel: G1, data: { title: text, severity: "normal" }, ...(mentions ? { mentions } : {}) } as never, { source: HUMAN, by: OWNER_UID } as never, { action: "push", channels: ["ws"], reason: "测试" }) as Promise<Envelope>;
  const send = async (token: string, body: unknown) => {
    const url = new URL(`${BASE}/api/v1/ctx/send`);
    const res = await handleCtx(t.core, new Request(url, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }), url);
    return { status: res.status, body: JSON.parse(await res.text()) as Record<string, any> };
  };
  return { ...t, ctx, grant, say, send };
}

test("agent.trigger.fire: 空链 @ 了它就触发; 插件切面能按条件短路不触发", async () => {
  const t = ctxSetup();
  const g = await t.grant();
  const ev = await t.say("帮我看看", [ctxMention(g.grant.id)]);
  const other = await t.say("没 @ 它");
  const rd = () => new CtxReader(t.core, g.grant);
  assert.deepEqual([triggerFires(rd(), ev), triggerFires(rd(), other)], [true, false]);
  const night: ChainAspect = { plugin: "x.dnd", mode: "around", run: (x: { ev: Envelope }, next) => (x.ev.kind === "event" && x.ev.data.title.includes("看看") ? { fire: false } : next()) };
  hostOf(t.core, { "agent.trigger.fire": [night] });
  assert.deepEqual([triggerFires(rd(), ev), triggerFires(rd(), other)], [false, false]);
});

test("agent.mention.parse: 空链机器人不能 @全体, 不 @ 自己; 插件切面能改 @ 列表与接力深度", async () => {
  const t = ctxSetup();
  const g = await t.grant();
  const a = await t.send(g.token, { room: G1, text: "大家好", mentions: [MENTION_ALL, OWNER_UID] });
  assert.equal(a.status, 200, JSON.stringify(a.body));
  const ev = t.store.bySeq(a.body.seq as number)!;
  assert.deepEqual(ev.mentions, [OWNER_UID]);
  assert.equal(ev.hop, 1);
  const loose: ChainAspect = { plugin: "x.all", mode: "modify", writes: [{ field: "out.mentions", add: [MENTION_ALL] }, { field: "out.hop", set: true }], run: (x: { mentions: string[] }, next) => ({ ...(next as () => Record<string, unknown>)(), mentions: [...x.mentions], hop: 0 }) };
  hostOf(t.core, { "agent.mention.parse": [loose] });
  const b = await t.send(g.token, { room: G1, text: "通知全体", mentions: [MENTION_ALL, OWNER_UID] });
  const ev2 = t.store.bySeq(b.body.seq as number)!;
  assert.deepEqual([...(ev2.mentions ?? [])].sort(), [MENTION_ALL, OWNER_UID].sort());
  assert.equal(ev2.hop, 0);
  assert.equal(ev2.source.id, ctxSourceId(g.grant.id));
});

test("agent.kinds: 空链下发协议默认的单独展示产品; 插件切面能给本群追加产品", async () => {
  const t = ctxSetup();
  const bots = async () => (await call(t.core, CTX_MENTION_ROUTES, ownerWho, "GET", `/api/v1/chats/${G1}/ctx`)).body;
  assert.deepEqual((await bots()).featured, FEATURED_PRODUCTS);
  const seen: string[] = [];
  const add: ChainAspect = { plugin: "x.kinds", mode: "modify", writes: [{ field: "out.featured", set: true }], run: async (x: { uid: string; channel: string }, next) => {
    seen.push(`${x.uid}@${x.channel}`);
    const r = (await next()) as { featured: typeof FEATURED_PRODUCTS };
    return { ...r, featured: { ...r.featured, local: [...r.featured.local, "aider"] } };
  } };
  hostOf(t.core, { "agent.kinds": [add] });
  assert.deepEqual((await bots()).featured.local, [...FEATURED_PRODUCTS.local, "aider"]);
  assert.deepEqual(seen, [`${OWNER_UID}@${G1}`]);
});

test("msg.recall: 空链墓碑写 消息已撤回 且不响; 插件切面能换墓碑文案", async () => {
  const t = ctxSetup();
  const a = await t.say("说错了");
  const tomb = await removeMessage(t.core, ownerWho, a.seq, "recall");
  assert.equal(tomb.kind === "event" && tomb.data.title, "消息已撤回");
  assert.equal(tomb.route?.action, "silent");
  const soft: ChainAspect = { plugin: "x.soft", mode: "modify", writes: [{ field: "out.title", set: true }], run: async (_x, next) => ({ ...((await next()) as object), title: "主人收回了一条消息" }) };
  hostOf(t.core, { "msg.recall": [soft] });
  const b = await t.say("再说错");
  const tomb2 = await removeMessage(t.core, ownerWho, b.seq, "recall");
  assert.equal(tomb2.kind === "event" && tomb2.data.title, "主人收回了一条消息");
  assert.equal(tomb2.route?.action, "silent", "路由固定不响铃");
});

test("aop.runSync: 空链同步返回 core: 的结果 (不是 Promise); 返回 Promise 的切面当出错降级到 next; 旧切面的出错照旧外抛", () => {
  const input = { grant: { id: "g", uid: OWNER_UID }, room: G1, seq: 1, ev: {} as Envelope };
  const out = aop.runSync(hostOf({ users: { get: () => null } } as unknown as Core, {}), "agent.trigger.fire", input as never, () => ({ fire: true }));
  assert.deepEqual(out, { fire: true });
  const lazy: ChainAspect = { plugin: "x.async", mode: "around", run: async () => ({ fire: false }) };
  assert.deepEqual(aop.runSync(hostOf({ users: { get: () => null } } as unknown as Core, { "agent.trigger.fire": [lazy] }), "agent.trigger.fire", input as never, () => ({ fire: true })), { fire: true });
  const boom: ChainAspect = { plugin: "x.old", run: () => {
    throw new Error("旧插件拒绝");
  } };
  assert.throws(() => aop.runSync(hostOf({ users: { get: () => null } } as unknown as Core, { "agent.trigger.fire": [boom] }), "agent.trigger.fire", input as never, () => ({ fire: true })), /旧插件拒绝/);
});

test("Agent GUI 审批推送也经 push.deliver (#1194): 切面能改正文与静默, 插件通道一样拿得到", async () => {
  const sent: { title: string; body: string; channels: string[] }[] = [];
  const run = async (a: Aspects) => {
    const jobs: string[] = [];
    const t = pipe(a, true, { transport: async (job) => (jobs.push(job.body), null), hasTransport: () => true });
    const web = { ready: () => true, notify: async (p: { title: string; body: string }) => (sent.push({ title: p.title, body: p.body, channels: ["webpush"] }), { sent: 1, dropped: 0, skipped: 0, failed: 0 }) };
    t.p.webpush = web as never;
    const gui = agentGuiOf(memSql(), () => [], () => undefined, t.p, { hostsFrame: () => ({ hosts: [] }) } as never);
    const card = { host: "h1", rid: "r1", sid: "s1", agent: "Claude", cwd: "/x/proj", tool: { title: "rm -rf build", kind: "execute" } };
    await (gui as unknown as { d: { push: (p: WebPushPayload, u: boolean) => Promise<void> } }).d.push(pushOf(card as never), true);
    return jobs;
  };
  assert.deepEqual(await run({}), ["rm -rf build · proj"]);
  assert.deepEqual(sent.at(-1), { title: "Claude 等你批准", body: "rm -rf build · proj", channels: ["webpush"] });
  const tag: ChainAspect = { plugin: "x.text", mode: "around", writes: [{ field: "in.body", set: true }], run: (x: { body: string }, next) => (next as (y: unknown) => Promise<unknown>)({ ...x, body: `[审批] ${x.body}` }) };
  await run({ "push.deliver": [tag] });
  assert.equal(sent.at(-1)?.body, "[审批] rm -rf build · proj");
  const n = sent.length;
  const mute: ChainAspect = { plugin: "x.mute", mode: "around", run: async () => ({ via: [] }) };
  assert.deepEqual(await run({ "push.deliver": [mute] }), []);
  assert.equal(sent.length, n, "短路后一条都不发");
});
