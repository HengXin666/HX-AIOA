import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxMention, ctxOpSnapWanted, parseCtxStreamFilter, type CtxGrantTarget, type CtxOpState, type CtxStreamFilter, type EventInput, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { CtxService } from "../src/ctx/service";
import { subFor, type StreamSub } from "../src/ctx/stream";
import { thread } from "../src/ctx/read";
import { turnResult } from "../src/ctx/turn";
import { OWNER_UID, chatCore } from "./chat-core";

// #1117: 收操作状态的 WS 一连上先推在跑回合快照 ctx_op_snap, 订阅方据此知道谁在跑, 重连靠它对账, 不轮询
const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const proj = (id: string): Project => ({ id, workspace: WS, name: id, access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });
const tick = () => new Promise((r) => setTimeout(r, 20));
type Snap = { t: string; ops: CtxOpState[] };

function setup() {
  const t = chatCore([ISSUER]);
  const host = { acceptWebSocket() {}, getWebSockets: () => [] };
  const ctx = new CtxService(t.sql, host as never, () => t.core);
  let n = 0;
  const gateway = { plugin: "test", run: async () => ({ accountId: "acc", projectId: "p1", messageId: `m${++n}` }) };
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, presence: { sent() {}, polled() {}, typed() {}, touch() {} }, l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : []) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.joinWorkspace(WS, ISSUER, "member");
  t.projects.ensureProject(proj("j:a"));
  t.projects.place(G1, "j:a", 0);
  const issue = async (name: string, perms: ("read" | "send")[], target?: CtxGrantTarget, topic?: number) => {
    const scope = target || topic ? { kind: "room", channel: G1, ...(topic ? { topic } : {}) } : { kind: "workspace", id: WS };
    const r = await ctx.store.issue(ISSUER, { kind: target ? "cloud-user" : "local", name, ...(target ? { product: "hark" } : {}), scope, perms, mention: { mode: "all" }, ttlMs: 86_400_000 } as never);
    const g = ctx.store.grant(r.grant.id)!;
    if (target) ctx.store.update({ ...g, target });
    ctx.store.join(ctx.store.grant(g.id)!);
    return g.id;
  };
  // 假 WS 连上: 按令牌建订阅后 attach, 只取快照帧
  const connect = async (gid: string, filter: CtxStreamFilter) => {
    const frames: Snap[] = [];
    const ws = { send: (x: string) => void frames.push(JSON.parse(x)), close() {}, deserializeAttachment: () => ({ ctx: gid, stream: filter }) } as unknown as WebSocket;
    await ctx.stream.attach(ws, (await subFor(t.core, ctx.store.grant(gid)!, filter, "ws")) as StreamSub, await t.core.store.head());
    await tick();
    return frames.filter((f) => f.t === "ctx_op_snap");
  };
  const say = async (ids: string[], text: string) => {
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: G1, mentions: ids.map(ctxMention) });
    const ev = await t.core.pipeline.fromInput(input, { source: { id: `user:${ISSUER}`, name: ISSUER, type: "user" }, by: ISSUER } as never, ROUTE_ROOM);
    await tick();
    return (ev as { seq: number }).seq;
  };
  const get = async (fn: typeof thread, gid: string, seq: number) => {
    const url = new URL(`http://x/api/v1/ctx/x/${seq}`);
    try {
      return { status: 200, body: await (await fn({ core: t.core, req: new Request(url), url, params: [String(seq)], grant: ctx.store.grant(gid)! })).json() };
    } catch (e) {
      return { status: (e as { status?: number }).status ?? 500, body: null };
    }
  };
  return { ...t, ctx, issue, connect, say, get };
}

test("连上先推快照: 等回调是 forwarded, 首条回复后盯梢中是 delivered, 落定后不在", async () => {
  const t = setup();
  const hark = await t.issue("Hark", ["read"], TARGET);
  const me = await t.issue("派活脚本", ["read", "send"]);
  assert.deepEqual((await t.connect(me, { kinds: ["op_state"] })).map((f) => f.ops), [[]]);
  const seq = await t.say([hark], "@Hark 修一下");
  let s = await t.connect(me, { kinds: ["op_state"] });
  assert.equal(s.length, 1);
  assert.deepEqual(s[0]!.ops.map((o) => [o.agent, o.agentName, o.seq, o.room, o.state]), [[hark, "Hark", seq, G1, "forwarded"]]);
  await t.ctx.bridged("gw", "m1", [{ type: "markdown", text: "好" }], true);
  s = await t.connect(me, {});
  assert.deepEqual(s[0]!.ops.map((o) => [o.seq, o.state, o.via]), [[seq, "delivered", "reply"]]);
  await t.ctx.bridgeEnd("gw", "m1");
  s = await t.connect(me, { kinds: ["op_state"] });
  assert.deepEqual(s[0]!.ops, []);
});

test("不收操作状态的订阅不推快照; 限群的订阅只给那个群的回合", async () => {
  const t = setup();
  const hark = await t.issue("Hark", ["read"], TARGET);
  const me = await t.issue("派活脚本", ["read", "send"]);
  await t.say([hark], "@Hark 看看");
  assert.equal((await t.connect(me, { kinds: ["text"] })).length, 0);
  assert.equal((await t.connect(me, { mentionOnly: true })).length, 0);
  assert.equal((await t.connect(me, { kinds: ["op_state"], rooms: [G1] }))[0]!.ops.length, 1);
  assert.equal((await t.connect(me, { kinds: ["op_state"], agents: ["Hark"] }))[0]!.ops.length, 1);
  assert.equal((await t.connect(me, { kinds: ["op_state"], agents: [hark] }))[0]!.ops.length, 1);
  assert.equal((await t.connect(me, { kinds: ["op_state"], agents: ["别人"] }))[0]!.ops.length, 0);
});

test("agent 参数解析成 agents, 去掉 ctx: 前缀", () => {
  assert.deepEqual(parseCtxStreamFilter(new URLSearchParams("kind=op_state&agent=ctx:ctx_a,白泽")), { kinds: ["op_state"], agents: ["ctx_a", "白泽"] });
});

test("只订操作状态的连接收不到消息帧, 也照样收快照", async () => {
  const t = setup();
  const me = await t.issue("派活脚本", ["read", "send"]);
  const frames: { t: string }[] = [];
  const ws = { send: (x: string) => void frames.push(JSON.parse(x)), close() {}, deserializeAttachment: () => ({ ctx: me, stream: { kinds: ["op_state"] } }) } as unknown as WebSocket;
  Object.assign(t.ctx.stream, { host: { getWebSockets: () => [ws] } });
  await t.ctx.stream.attach(ws, (await subFor(t.core, t.ctx.store.grant(me)!, { kinds: ["op_state"] }, "ws")) as StreamSub, await t.core.store.head());
  await t.say([], "大家好");
  assert.deepEqual(frames.map((f) => f.t), ["ctx_stream_hello", "ctx_op_snap"]);
});

test("ctxOpSnapWanted 与 ctxOpMatches 同口径", () => {
  assert.equal(ctxOpSnapWanted({}), true);
  assert.equal(ctxOpSnapWanted({ kinds: ["op_state", "text"] }), true);
  assert.equal(ctxOpSnapWanted({ kinds: ["text"] }), false);
  assert.equal(ctxOpSnapWanted({ from: ["x"] }), false);
  assert.equal(ctxOpSnapWanted({ mentionOnly: true }), false);
});

test("回合结果: 议题范围的令牌读不到别处的 thread, 但读得到它收得到状态的那一回合里被派活 Agent 的回复", async () => {
  const t = setup();
  const hark = await t.issue("Hark", ["read"], TARGET);
  // 只读一个 (不在的) 议题的令牌: 群流一概读不到, 和跨议题订阅的处境一样
  const sub = await t.issue("订阅方", ["read"], undefined, 999);
  const seq = await t.say([hark], "@Hark 修一下");
  await t.ctx.bridged("gw", "m1", [{ type: "markdown", text: "修好了, PR #9" }], true);
  await t.say([], "路人插一句");
  assert.equal((await t.get(thread, sub, seq)).status, 404);
  const r = await t.get(turnResult, sub, seq);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.agents, [{ id: hark, name: "Hark" }]);
  assert.equal(r.body.replies.length, 1);
  assert.equal(r.body.replies[0].from, `ctx:${hark}`);
  assert.match(JSON.stringify(r.body.replies[0]), /修好了/);
  assert.equal((await t.get(turnResult, sub, seq + 1)).status, 404);
});
