import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_OP_KIND, ctxMention, ctxOpMatches, ctxOpReasonOf, parseCtxStreamFilter, type CtxGrantTarget, type CtxOpState, type CtxStreamFilter, type EventInput, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { CtxService } from "../src/ctx/service";
import { CTX_STREAM_TAG } from "../src/ctx/stream";
import { ApiFail } from "../src/http";
import { OWNER_UID, chatCore } from "./chat-core";

// #1053: 桥接派活的状态迁移 (forwarded / switching / delivered / done / failed) 秒级推给能读那个群的流订阅, 不落库
const WS = "w:team";
const G1 = "1001";
const G3 = "1003";
const ISSUER = "u_in";
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const proj = (id: string, access: Project["access"]): Project => ({ id, workspace: WS, name: id, access, status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });
const tick = () => new Promise((r) => setTimeout(r, 20));
type Frame = { t: string; event: CtxOpState };

function setup(send: (n: number) => Promise<unknown> | unknown = () => undefined) {
  const t = chatCore([ISSUER]);
  const socks = new Map<string, WebSocket[]>();
  const host = { acceptWebSocket: (ws: WebSocket, tags: string[]) => tags.forEach((g) => socks.set(g, [...(socks.get(g) ?? []), ws])), getWebSockets: (tag?: string) => socks.get(tag ?? "") ?? [] };
  const ctx = new CtxService(t.sql, host as never, () => t.core);
  let n = 0;
  const gateway = {
    plugin: "test",
    run: async () => {
      await send(++n);
      return { accountId: "acc", projectId: "p1", messageId: `m${n}` };
    },
  };
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, presence: { sent() {}, polled() {}, typed() {}, touch() {} }, l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : []) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.joinWorkspace(WS, ISSUER, "member");
  t.projects.ensureProject(proj("j:a", "workspace"));
  t.projects.ensureProject(proj("j:b", "invite"));
  t.projects.place(G1, "j:a", 0);
  t.projects.place(G3, "j:b", 0);
  const issue = async (name: string, perms: ("read" | "send")[], target?: CtxGrantTarget) => {
    const r = await ctx.store.issue(ISSUER, { kind: target ? "cloud-user" : "local", name, ...(target ? { product: "hark" } : {}), scope: target ? { kind: "room", channel: G1 } : { kind: "workspace", id: WS }, perms, mention: { mode: "all" }, ttlMs: 86_400_000 } as never);
    const g = ctx.store.grant(r.grant.id)!;
    if (target) ctx.store.update({ ...g, target });
    ctx.store.join(ctx.store.grant(g.id)!);
    return g.id;
  };
  // 假 WS 订阅: 附件里带令牌与过滤条件, 记下收到的 ctx_op 帧
  const watch = (gid: string, filter: CtxStreamFilter) => {
    const frames: Frame[] = [];
    const ws = { send: (x: string) => void frames.push(JSON.parse(x)), close() {}, deserializeAttachment: () => ({ ctx: gid, stream: filter }) } as unknown as WebSocket;
    host.acceptWebSocket(ws, [CTX_STREAM_TAG]);
    return () => frames.filter((f) => f.t === "ctx_op").map((f) => f.event);
  };
  const say = async (ids: string[], text: string) => {
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: G1, mentions: ids.map(ctxMention) });
    const ev = await t.core.pipeline.fromInput(input, { source: { id: `user:${ISSUER}`, name: ISSUER, type: "user" }, by: ISSUER } as never, ROUTE_ROOM);
    await tick();
    return (ev as { seq: number }).seq;
  };
  return { ...t, ctx, issue, watch, say };
}

test("转发成功推 forwarded, 首条回复到推 delivered, 落定推 done; 重复落定不再推; 不写消息", async () => {
  const t = setup();
  const hark = await t.issue("Hark", ["read"], TARGET);
  const me = await t.issue("派活脚本", ["read", "send"]);
  const ops = t.watch(me, {});
  const seq = await t.say([hark], "@Hark 修一下");
  const head = await t.core.store.head();
  await t.ctx.bridged("gw", "m1", [{ type: "markdown", text: "好" }], true);
  await t.ctx.bridgeEnd("gw", "m1");
  await t.ctx.bridgeEnd("gw", "m1");
  await tick();
  const got = ops();
  assert.deepEqual(got.map((o) => o.state), ["forwarded", "delivered", "done"]);
  assert.deepEqual([got[0]!.kind, got[0]!.op, got[0]!.seq, got[0]!.room, got[0]!.agent, got[0]!.agentName], [CTX_OP_KIND, "dispatch", seq, G1, hark, "Hark"]);
  assert.equal(got[0]!.text, `[派活] Hark #${seq} 已转给它`);
  assert.equal((await t.core.store.since(head, 50)).filter((e) => JSON.stringify(e).includes(CTX_OP_KIND)).length, 0, "操作状态不落成消息");
});

test("网关 403 换 IP 用尽 / 像额度的报错 / 发送异常: 同一轮就推 failed 带原因", async () => {
  const errs = [Object.assign(new ApiFail(403, "cloud_agent", "hark_forbidden (已自动换 IP 3 次)"), { rotated: 3 }), new ApiFail(409, "cloud_agent", "账号额度不足"), new Error("socket hang up")];
  const t = setup((n) => {
    throw errs[n - 1];
  });
  const hark = await t.issue("Hark", ["read"], TARGET);
  const me = await t.issue("派活脚本", ["read", "send"]);
  const ops = t.watch(me, { kinds: [CTX_OP_KIND] });
  for (const text of ["一", "二", "三"]) await t.say([hark], `@Hark ${text}`);
  await tick();
  const got = ops();
  assert.deepEqual(got.map((o) => [o.state, o.reason]), [["failed", "ip"], ["failed", "no_quota"], ["failed", "send_fail"]]);
  assert.equal(got[0]!.rotations, 3);
  assert.match(got[0]!.text, /^\[派活\] Hark #\d+ 失败: IP 被拦 \(已换 3 次\)$/);
});

test("换 IP 时这个账号上正在发的转发推 switching (带 retryAt), 别的账号不推", async () => {
  let ctxRef: CtxService | null = null;
  const t = setup(async () => {
    ctxRef!.switching(ISSUER, { gateway: "gw", accountId: "other", rotations: 1, retryAt: 1 });
    ctxRef!.switching(ISSUER, { gateway: "gw", accountId: "acc", rotations: 1, retryAt: Date.now() + 3000 });
  });
  ctxRef = t.ctx;
  const hark = await t.issue("Hark", ["read"], TARGET);
  const me = await t.issue("派活脚本", ["read", "send"]);
  const ops = t.watch(me, {});
  await t.say([hark], "@Hark 干活");
  await tick();
  const got = ops();
  assert.deepEqual(got.map((o) => o.state), ["switching", "forwarded"]);
  assert.ok(got[0]!.retryAt! > Date.now());
  assert.match(got[0]!.text, /换 IP 中 \(第 1 次, \d 秒后重发\)/);
});

test("订阅条件: kind 不含 op_state 不推, from / @我 只收窄消息, 指定别的群不推; 读不到的群不推", async () => {
  const t = setup();
  const hark = await t.issue("Hark", ["read"], TARGET);
  const me = await t.issue("派活脚本", ["read", "send"]);
  const subs = { all: t.watch(me, {}), text: t.watch(me, { kinds: ["text"] }), op: t.watch(me, { kinds: ["text", CTX_OP_KIND] }), mention: t.watch(me, { mentionOnly: true }), other: t.watch(me, { rooms: ["1002"] }) };
  await t.say([hark], "@Hark 一");
  await tick();
  assert.deepEqual(Object.fromEntries(Object.entries(subs).map(([k, f]) => [k, f().length])), { all: 1, text: 0, op: 1, mention: 0, other: 0 });
  const blind = t.watch(me, {});
  t.ctx.stream.op({ kind: CTX_OP_KIND, op: "dispatch", seq: 1, room: G3, agent: "x", agentName: "x", state: "forwarded", ts: 1, text: "" });
  await tick();
  assert.equal(blind().length, 0, "邀请制群它读不到");
});

test("协议: kind=op_state 能解析, 原因分类", () => {
  assert.deepEqual(parseCtxStreamFilter(new URLSearchParams("kind=op_state,text")), { kinds: [CTX_OP_KIND, "text"] });
  assert.equal(ctxOpMatches({ room: "a" } as CtxOpState, { topics: [3] }), true, "topic 只收窄消息");
  assert.deepEqual(
    [
      { status: 403, message: "x", rotated: 2 },
      { status: 429, message: "slow down" },
      { status: 400, message: "usage limit reached" },
      { status: 401, message: "bad token" },
      { status: 404, message: "no agent" },
      { status: 502, message: "连不上云端" },
      { message: "boom" },
    ].map(ctxOpReasonOf),
    ["ip", "no_quota", "no_quota", "auth", "gone", "network", "send_fail"],
  );
});
