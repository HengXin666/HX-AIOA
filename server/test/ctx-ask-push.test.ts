import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_ASK_KIND, ctxAskMatches, ctxMention, parseCtxStreamFilter, type CtxAskReply, type CtxDispatchReply, type CtxGrant, type CtxGrantTarget, type CtxStreamFilter, type EventInput, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { dispatchReply } from "../src/ctx/dispatch";
import { CtxService } from "../src/ctx/service";
import { CTX_STREAM_TAG } from "../src/ctx/stream";
import { threadSchema } from "../src/ctx/thread-store";
import { OWNER_UID, chatCore } from "./chat-core";

// #1169: 直连 ask 发出后不再退避轮询 GET /ctx/dispatch/{id}; 回复到时服务端经 /ctx/stream 推 ctx_ask 给发起的令牌, WS 不通时 ?wait= 长轮询由同一事件叫醒
const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const proj = (id: string): Project => ({ id, workspace: WS, name: id, access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

function setup() {
  const t = chatCore([ISSUER]);
  const socks = new Map<string, WebSocket[]>();
  const host = { acceptWebSocket: (ws: WebSocket, tags: string[]) => tags.forEach((g) => socks.set(g, [...(socks.get(g) ?? []), ws])), getWebSockets: (tag?: string) => socks.get(tag ?? "") ?? [] };
  const ctx = new CtxService(t.sql, host as never, () => t.core);
  threadSchema(t.sql); // reply 记成会诊线程的 answer (#2425), 表在 Hub init 里建
  const gateway = { plugin: "test", run: async () => ({ accountId: "acc", projectId: "p1", messageId: "m1" }) };
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, presence: { sent() {}, polled() {}, typed() {}, touch() {} }, l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : []) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.joinWorkspace(WS, ISSUER, "member");
  t.projects.ensureProject(proj("j:a"));
  t.projects.place(G1, "j:a", 0);
  const issue = async (name: string, perms: string[], target?: CtxGrantTarget) => {
    const r = await ctx.store.issue(ISSUER, { kind: target ? "cloud-user" : "local", name, ...(target ? { product: "hark" } : {}), scope: target ? { kind: "room", channel: G1 } : { kind: "workspace", id: WS }, perms, mention: { mode: "all" }, ttlMs: 86_400_000 } as never);
    const g = ctx.store.grant(r.grant.id)!;
    if (target) ctx.store.update({ ...g, target });
    ctx.store.join(ctx.store.grant(g.id)!);
    return g.id;
  };
  // 假 WS 订阅: 附件里带令牌与过滤条件, 记下收到的 ctx_ask 帧
  const watch = (gid: string, filter: CtxStreamFilter) => {
    const frames: Array<{ t: string; event: CtxAskReply }> = [];
    const ws = { send: (x: string) => void frames.push(JSON.parse(x)), close() {}, deserializeAttachment: () => ({ ctx: gid, stream: filter }) } as unknown as WebSocket;
    host.acceptWebSocket(ws, [CTX_STREAM_TAG]);
    return () => frames.filter((f) => f.t === "ctx_ask").map((f) => f.event);
  };
  return { ...t, ctx, issue, watch };
}

test("回复到: 只推给发起 ask 的令牌, 帧里是它拿到的 messageId; 同一颁发人别的令牌, 没 dispatch 的, 订阅条件不含 ask_reply 的都收不到", async () => {
  const t = setup();
  const me = await t.issue("问额度脚本", ["read", "dispatch"]);
  const sib = await t.issue("别的脚本", ["read", "dispatch"]);
  const ro = await t.issue("只读", ["read"]);
  const got = { me: t.watch(me, { kinds: [CTX_ASK_KIND] }), meText: t.watch(me, { kinds: ["text"] }), sib: t.watch(sib, {}), ro: t.watch(ro, {}) };
  const head = await t.core.store.head();
  t.ctx.stream.asked("hark_m1", me);
  t.ctx.stream.ask(ISSUER, "gw", "m1", "done");
  await tick();
  assert.deepEqual(
    got.me().map((e) => [e.kind, e.messageId, e.gateway, e.status]),
    [[CTX_ASK_KIND, "hark_m1", "gw", "done"]],
  );
  assert.deepEqual([got.meText().length, got.sib().length, got.ro().length], [0, 0, 0]);
  assert.equal(await t.core.store.head(), head, "不落库");
});

test("记不得发起者 (DO 换实例): 同一颁发人有 dispatch 的令牌都给, 没 dispatch 的与别的账号不给; 桥接转发不推", async () => {
  const t = setup();
  const hark = await t.issue("Hark", ["read"], TARGET);
  const me = await t.issue("问额度脚本", ["read", "dispatch"]);
  const ro = await t.issue("只读", ["read"]);
  const got = { me: t.watch(me, {}), ro: t.watch(ro, {}) };
  t.ctx.stream.ask(ISSUER, "gw", "m9", "error");
  t.ctx.stream.ask("u_other", "gw", "m8", "done");
  await tick();
  assert.deepEqual(got.me().map((e) => [e.messageId, e.status]), [["m9", "error"]]);
  assert.equal(got.ro().length, 0);
  const input = messageInput({ text: "@Hark 干活" }) as EventInput;
  Object.assign(input, { channel: G1, mentions: [ctxMention(hark)] });
  await t.core.pipeline.fromInput(input, { source: { id: `user:${ISSUER}`, name: ISSUER, type: "user" }, by: ISSUER } as never, ROUTE_ROOM);
  await tick();
  assert.ok(t.ctx.store.bridgeByMid("gw", "m1"), "群里 @ 已转给网关");
  t.ctx.stream.ask(ISSUER, "gw", "m1", "done");
  await tick();
  assert.equal(got.me().length, 1, "桥接回合有操作状态帧, 不另推 ctx_ask");
});

test("waitAsk: 回复到马上醒; 取回复途中已到过的 (since 之后) 不等; 没到就到点", async () => {
  const t = setup();
  const w = t.ctx.stream.waitAsk("hark_m2", 5000);
  t.ctx.stream.ask(ISSUER, "gw", "m2", "done");
  assert.equal(await w, "event", "前缀不同也认同一条");
  const since = Date.now() - 1000;
  assert.equal(await t.ctx.stream.waitAsk("m2", 5000, since), "event");
  assert.equal(await t.ctx.stream.waitAsk("m3", 30), "timeout");
});

test("GET /ctx/dispatch/{id}?wait=: 还没回复时挂起, 回调一到醒来再取一次就回; 不带 wait 马上回; 到点回 pending", async () => {
  const t = setup();
  const state = { pending: true, calls: 0 };
  const stub = { plugin: "test", run: async (x: { messageId: string }) => (state.calls++, { messageId: x.messageId, pending: state.pending, ...(state.pending ? {} : { text: "额度剩 60%" }), status: state.pending ? "running" : "done" }) };
  const core = { ctx: t.ctx, l2a: { aspects: (p: string) => (p === "ctx.dispatch.reply" ? [stub] : []) } };
  const grant = { id: "ctx_1", uid: ISSUER, perms: ["dispatch"] } as unknown as CtxGrant;
  const req = (q: string, id = "hark_m4") => ({ core, grant, url: new URL(`https://aioa.example.com/api/v1/ctx/dispatch/${id}${q}`), params: [id], req: new Request("https://aioa.example.com") }) as never;
  const read = async (r: Response) => (await r.json()) as CtxDispatchReply;

  const bare = await read(await dispatchReply(req("")));
  assert.deepEqual([bare.pending, bare.waited], [true, undefined]);
  assert.equal(state.calls, 1, "不带 wait 只取一次");

  state.calls = 0;
  const t0 = Date.now();
  const p = dispatchReply(req("?wait=10"));
  await tick(50);
  state.pending = false;
  t.ctx.stream.ask(ISSUER, "gw", "m4", "done");
  const r = await read(await p);
  assert.deepEqual([r.pending, r.text, r.waited], [false, "额度剩 60%", true], "waited 告诉 CLI 服务端认 ?wait=, 不用自己退避");
  assert.equal(state.calls, 2, "挂起期间不再取, 醒来取一次");
  assert.ok(Date.now() - t0 < 2000);

  // 换一条从没回复过的: m4 刚到的回复若与这次请求同一毫秒, 会被当成 since 之后到过而马上醒 (CI 偶发红)
  state.pending = true;
  state.calls = 0;
  const late = await read(await dispatchReply(req("?wait=1", "hark_m5")));
  assert.equal(late.pending, true);
  assert.equal(state.calls, 1, "到点没回调: 只取过开头那一次");
});

test("协议: kind=ask_reply 能解析; 没指定 kind 时带群等条件的订阅不收", () => {
  assert.deepEqual(parseCtxStreamFilter(new URLSearchParams("kind=ask_reply")), { kinds: [CTX_ASK_KIND] });
  assert.equal(ctxAskMatches({}), true);
  assert.equal(ctxAskMatches({ rooms: [G1] }), false);
  assert.equal(ctxAskMatches({ kinds: ["text"] }), false);
  assert.equal(ctxAskMatches({ kinds: ["text", CTX_ASK_KIND] }), true);
});
