import assert from "node:assert/strict";
import { test } from "node:test";
import type { CtxScope, Project } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { CTX_STREAM_TAG, STREAM_TAG_PREFIX } from "../src/ctx/stream";
import { relayOpen } from "../src/ctx/relay";
import { OWNER_UID, chatCore } from "./chat-core";

// #1837: 等待挂在读副本上, relay 连接要收齐等待用的帧 (快照, ctx_op, 发起令牌的 ctx_ask), hello 说明副本能不能照 core 答带过滤的等待
const WS = "w:team";
const G1 = "1001";
const BASE = "https://aioa.test";
const proj = (id: string): Project => ({ id, workspace: WS, name: id, access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });
type Fake = WebSocket & { frames: Record<string, any>[] };
const flush = () => new Promise((r) => setTimeout(r, 20));

function setup() {
  const t = chatCore(["u_in"]);
  const socks = new Map<string, WebSocket[]>();
  const host = {
    acceptWebSocket: (ws: WebSocket, tags: string[]) => tags.forEach((g) => socks.set(g, [...(socks.get(g) ?? []), ws])),
    getWebSockets: (tag?: string) => socks.get(tag ?? "") ?? [],
  };
  const ctx = new CtxService(t.sql, host as never, () => t.core);
  const l2a: Record<string, unknown> = { on: () => false, get: () => null, publish: () => undefined };
  Object.assign(t.core, { ctx, l2a, config: { settings: async () => ({}) }, presence: { sent() {}, polled() {}, typed() {} } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.joinWorkspace(WS, "u_in", "member");
  t.projects.ensureProject(proj("j:a"));
  t.projects.place(G1, "j:a", 0);
  const grant = async (perms: string[], scope: CtxScope = { kind: "project", id: "j:a" }) =>
    (await ctx.store.issue("u_in", { kind: "local", name: "Codex", scope, perms: perms as never, ttlMs: 86_400_000 })).grant;
  /** 照 streamRoute 的 relay 分支接一条读副本连接 (过滤同 hxoad: 不带)。 */
  const relayWs = async (g: Awaited<ReturnType<typeof grant>>): Promise<Fake> => {
    const s = { frames: [] as Record<string, any>[] } as Fake;
    const o = await relayOpen(t.core, g, new URL(`${BASE}/api/v1/ctx/stream?relay=1&ro=1`));
    let att: object = { ...o.att, ctx: g.id, stream: {}, relay: true };
    Object.assign(s, { send: (x: string) => void s.frames.push(JSON.parse(x)), close: () => undefined, deserializeAttachment: () => att, serializeAttachment: (x: object) => void (att = x) });
    host.acceptWebSocket(s, [CTX_STREAM_TAG, STREAM_TAG_PREFIX + g.id, ...o.relay!.tags]);
    const sub = await o.open({}, "ws");
    assert.ok(typeof sub !== "string");
    await ctx.stream.attach(s, sub, await t.core.store.head(), true, !!o.relay!.attach);
    o.relay!.attach?.(s, await t.core.store.head());
    return s;
  };
  return { ...t, ctx, l2a, grant, relayWs };
}

test("relay 连接: hello 带 ops 与 opCore, 快照紧跟 hello, 之后 ctx_op 与发起令牌的 ctx_ask; ask 不推给同一颁发人别的令牌的副本", async () => {
  const t = setup();
  const g = await t.grant(["read", "listen", "send", "dispatch"]);
  const ws = await t.relayWs(g);
  await flush();
  assert.deepEqual([ws.frames[0]!.t, ws.frames[0]!.ops, ws.frames[0]!.opCore], ["ctx_stream_hello", true, true]);
  assert.deepEqual([ws.frames[1]!.t, ws.frames[1]!.ops], ["ctx_op_snap", []]);
  const op = { kind: "op_state", op: "dispatch", seq: 7, room: G1, agent: "a1", agentName: "小A", state: "forwarded", ts: 1, text: "[派活] 小A #7 已转给它" } as const;
  t.ctx.stream.op(op);
  t.ctx.stream.asked("hark_m9", g.id);
  t.ctx.stream.ask("u_in", "gw", "m9", "done");
  await flush();
  assert.deepEqual(ws.frames.find((f) => f.t === "ctx_op")?.event, op);
  assert.equal(ws.frames.find((f) => f.t === "ctx_ask")?.event.messageId, "hark_m9");
  const other = await t.relayWs(await t.grant(["read", "dispatch"]));
  t.ctx.stream.asked("hark_m10", g.id);
  t.ctx.stream.ask("u_in", "gw", "m10", "done");
  await flush();
  assert.equal(other.frames.some((f) => f.t === "ctx_ask"), false);
});

test("ctx.stream.op 或 ctx.stream.ask 有切面: opCore 为假 (副本不答带过滤的等待与 ask 等待), 消息过滤的 matchCore 不受影响", async () => {
  for (const point of ["ctx.stream.op", "ctx.stream.ask"]) {
    const t = setup();
    t.l2a.aspects = (p: string) => (p === point ? [{ plugin: "x" }] : []);
    const ws = await t.relayWs(await t.grant(["read", "listen", "dispatch"]));
    await flush();
    assert.equal(ws.frames[0]!.opCore, false, point);
    assert.equal(ws.frames[0]!.matchCore, true, point);
  }
});
