import assert from "node:assert/strict";
import { test } from "node:test";
import type { CtxScope, Project } from "@hx-aioa/protocol";
import { CTX_STREAM_TAG, STREAM_TAG_PREFIX } from "../src/ctx/stream";
import { CtxService } from "../src/ctx/service";
import { relayOpen } from "../src/ctx/relay";
import { BASE, OWNER_UID, chatCore } from "./chat-core";

// #2004: 读防护 core 对单群令牌原样放行, 任务群变了 (被 @ 接活, 回合落定) 读得到的不变, 不推 tasks 让读副本整份作废; 多群范围的照推
const WS = "w:team";
const G1 = "1001";
const ROUTE = { action: "push", channels: ["ws"], reason: "测试" } as const;
const proj = (id: string): Project => ({ id, workspace: WS, name: id, access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });
const flush = () => new Promise((z) => setTimeout(z, 20));

async function tasksFrames(scope: CtxScope) {
  const t = chatCore(["u_in", "u_b"]);
  const socks = new Map<string, WebSocket[]>();
  const host = { acceptWebSocket(ws: WebSocket, tags: string[]) { for (const g of tags) socks.set(g, [...(socks.get(g) ?? []), ws]); }, getWebSockets: (g?: string) => socks.get(g ?? "") ?? [] };
  const ctx = new CtxService(t.sql, host as never, () => t.core);
  const hub = { of: () => ({ bases: () => [] }), push: { get: () => ({ ov: 1 }) }, live: { server: () => "hxoad/2.31.33" } };
  Object.assign(t.core, { ctx, l2a: { on: () => false, get: () => hub, publish: () => undefined }, config: { settings: async () => ({}) }, presence: { sent() {}, polled() {}, typed() {} } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of ["u_in", "u_b"]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj("j:a"));
  t.projects.place(G1, "j:a", 0);
  const r = await ctx.store.issue("u_in", { kind: "local", name: "Codex", scope, perms: ["read", "listen", "send"] as never, ttlMs: 9e9 });
  const ws = { frames: [] as Record<string, any>[] } as WebSocket & { frames: Record<string, any>[] };
  Object.assign(ws, { send: (x: string) => void ws.frames.push(JSON.parse(x)), close() {}, deserializeAttachment: () => ({ ctx: r.grant.id, stream: {}, relay: true }) });
  const o = await relayOpen(t.core, r.grant, new URL(`${BASE}/api/v1/ctx/stream?relay=1`));
  host.acceptWebSocket(ws, [CTX_STREAM_TAG, STREAM_TAG_PREFIX + r.grant.id, ...o.relay!.tags]);
  const sub = await o.open({}, "ws");
  assert.ok(typeof sub !== "string");
  await ctx.stream.attach(ws, sub, await t.core.store.head(), true, !!o.relay!.attach);
  const a = await t.core.pipeline.fromInput({ kind: "event", channel: G1, data: { title: "@它 干活", severity: "normal" } } as never, { source: { id: "user:u_b", name: "u_b", type: "user" }, by: "u_b" } as never, ROUTE);
  await flush();
  ws.frames.length = 0;
  ctx.store.noteCause(r.grant.id, G1, { seq: a.seq, hop: 0 });
  await flush();
  return ws.frames.filter((f) => f.t === "ctx_relay_dirty" && f.what === "tasks").length;
}

test("#2004 单群令牌任务群变了不推 tasks", async () => {
  assert.equal(await tasksFrames({ kind: "room", channel: G1 }), 0);
});

test("#2004 多群范围 (项目) 的令牌任务群变了照推 tasks", async () => {
  assert.equal(await tasksFrames({ kind: "project", id: "j:a" }), 1);
});
