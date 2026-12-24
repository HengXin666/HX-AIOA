import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_HEADER_CURSOR, CTX_LISTEN_PRESET, ctxMention, type CtxScope, type Envelope, type Project } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { handleCtx } from "../src/ctx/route";
import { attachListen, HEADER_CTX_ROOM, listenSub, listenTag } from "../src/ctx/listen";
import { BASE, OWNER_UID, chatCore } from "./chat-core";

// #1195 H8: /ctx/listen 是 /ctx/stream 的触发预设, 由 StreamHub 同一个投递核心发帧; 旧路径, 参数与回应形状不变
const WS = "w:team";
const G1 = "1001";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const proj = (id: string): Project => ({ id, workspace: WS, name: id, access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });
type Fake = WebSocket & { frames: Record<string, any>[]; closed?: { code: number; reason: string } };

function setup() {
  const t = chatCore(["u_in", "u_b"]);
  const socks = new Map<string, WebSocket[]>();
  const host = {
    acceptWebSocket(ws: WebSocket, tags: string[]) {
      for (const tag of tags) socks.set(tag, [...(socks.get(tag) ?? []), ws]);
    },
    getWebSockets: (tag?: string) => socks.get(tag ?? "") ?? [],
  };
  const ctx = new CtxService(t.sql, host as never, () => t.core);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, presence: { sent() {}, polled() {}, typed() {} } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of ["u_in", "u_b"]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj("j:a"));
  t.projects.place(G1, "j:a", 0);
  const say = (uid: string, text: string, extra: Partial<Envelope> = {}) =>
    t.core.pipeline.fromInput({ kind: "event", channel: G1, data: { title: text, severity: "normal" }, ...extra } as never, { source: { id: `user:${uid}`, name: uid, type: "user" }, by: uid }, ROUTE_ROOM);
  const grant = async (scope: CtxScope = { kind: "project", id: "j:a" }) => {
    const r = await ctx.store.issue("u_in", { kind: "local", name: "Codex", scope, perms: ["read", "listen", "send"], ttlMs: 90 * 86_400_000 });
    const get = async (path: string) => {
      const url = new URL(`${BASE}/api/v1/ctx${path}`);
      const res = await handleCtx(t.core, new Request(url, { headers: { Authorization: `Bearer ${r.token}` } }), url);
      const text = await res.text();
      return { status: res.status, headers: res.headers, text, body: (text.startsWith("{") ? JSON.parse(text) : null) as Record<string, any> };
    };
    return { ...r, at: ctxMention(r.grant.id), get };
  };
  const fakeWs = (tag: string): Fake => {
    const s = { frames: [] as Record<string, any>[] } as Fake;
    Object.assign(s, {
      send: (x: string) => void s.frames.push(JSON.parse(x)),
      close: (code: number, reason: string) => void (s.closed = { code, reason }),
      deserializeAttachment: () => ({ ctx: "", stream: CTX_LISTEN_PRESET }),
    });
    host.acceptWebSocket(s, [tag]);
    return s;
  };
  return { ...t, ctx, say, grant, fakeWs };
}

const flush = () => new Promise((r) => setTimeout(r, 20));

test("listen = stream 的 mention 预设: 同一条 @ 两边都有且游标相同, 普通消息与 @ 全体两边都没有; 触发包与空闲的旧形状不变", async () => {
  const t = setup();
  const g = await t.grant();
  const start = t.core.store.head();
  await t.say("u_b", "普通消息");
  await t.say("u_b", "@全体", { mentions: ["all", "u_in"] } as never);
  const hit = await t.say("u_in", "@Codex 帮忙", { mentions: [g.at] } as never);
  const s = await g.get(`/stream?cursor=${start}&wait=0&mention=1`);
  assert.deepEqual(s.body.events.map((e: { seq: number; mentionsMe: boolean }) => [e.seq, e.mentionsMe]), [[hit.seq, true]]);
  const j = await g.get(`/listen?cursor=${start}&wait=0&format=json`);
  assert.equal(j.status, 200);
  assert.deepEqual(Object.keys(j.body).sort(), ["chain", "context", "cursor", "trigger"]);
  assert.equal(j.body.cursor, hit.seq);
  assert.equal(j.body.trigger.seq, hit.seq);
  const txt = await g.get(`/listen?cursor=${start}&wait=0`);
  assert.equal(txt.headers.get(CTX_HEADER_CURSOR), String(hit.seq));
  assert.equal(txt.headers.get(HEADER_CTX_ROOM), G1);
  assert.match(txt.text, /^cursor=\d+/);
  const idle = await g.get(`/listen?cursor=${hit.seq}&wait=0&format=json`);
  assert.deepEqual(idle.body, { idle: true, cursor: t.core.store.head() });
  const none = await g.get(`/listen?cursor=${hit.seq}&wait=0`);
  assert.equal(none.status, 204);
  assert.equal(none.headers.get(CTX_HEADER_CURSOR), String(t.core.store.head()));
});

test("listen 长轮询挂在 StreamHub: @ 它才醒并带回那条, 吊销放掉给空闲", async () => {
  const t = setup();
  const g = await t.grant();
  const pending = g.get(`/listen?cursor=${t.core.store.head()}&wait=5&format=json`);
  await flush();
  assert.equal(t.ctx.waiting(g.grant.id), 1);
  assert.equal(t.ctx.stream.presetWaiting(g.grant.id), 1);
  await t.say("u_b", "普通消息");
  assert.equal(t.ctx.waiting(g.grant.id), 1);
  const hit = await t.say("u_in", "@Codex 看下", { mentions: [g.at] } as never);
  assert.equal((await pending).body.trigger.seq, hit.seq);
  const again = g.get(`/listen?cursor=${hit.seq}&wait=5&format=json`);
  await flush();
  t.ctx.revoked(g.grant.id);
  assert.deepEqual((await again).body, { idle: true, cursor: t.core.store.head() });
});

test("listen 的 WS 走 StreamHub 串行链: 先补发积压的触发, 实时的只推一次, 补过的不重推; 吊销关掉", async () => {
  const t = setup();
  const g = await t.grant();
  const start = t.core.store.head();
  const old = await t.say("u_in", "@Codex 早先的", { mentions: [g.at] } as never);
  const ws = t.fakeWs(listenTag(g.grant.id));
  const sub = await listenSub(t.core, g.grant, "ws");
  assert.ok(typeof sub !== "string");
  attachListen(t.core, ws, sub, start);
  await flush();
  assert.deepEqual(ws.frames.map((f) => [f.t, f.packet.cursor]), [["ctx_trigger", old.seq]]);
  await t.say("u_b", "不相干");
  const live = await t.say("u_in", "@Codex 现在的", { mentions: [g.at] } as never);
  await flush();
  assert.deepEqual(ws.frames.map((f) => f.packet.cursor), [old.seq, live.seq]);
  assert.equal(ws.frames[1]!.packet.trigger.seq, live.seq);
  t.ctx.revoked(g.grant.id);
  assert.equal(ws.closed?.code, 4401);
});

test("ctx.stream.match 的切面同样管 listen 预设: 拒了的 @ 长轮询不给, WS 不推, 别的照常", async () => {
  const t = setup();
  const g = await t.grant();
  const deny = { plugin: "p", run: async (x: { event: { text: string } }, next: (y?: unknown) => Promise<{ deliver: boolean }>) => ({ ...(await next(x)), ...(x.event.text.includes("秘密") ? { deliver: false } : {}) }) };
  Object.assign(t.core, { l2a: { aspects: (p: string) => (p === "ctx.stream.match" ? [deny] : []) } });
  const start = t.core.store.head();
  const ws = t.fakeWs(listenTag(g.grant.id));
  const sub = await listenSub(t.core, g.grant, "ws");
  assert.ok(typeof sub !== "string");
  attachListen(t.core, ws, sub, start);
  const hidden = await t.say("u_in", "@Codex 秘密", { mentions: [g.at] } as never);
  await flush();
  assert.equal(ws.frames.length, 0);
  assert.equal((await g.get(`/listen?cursor=${start}&wait=0`)).status, 204);
  const ok = await t.say("u_in", "@Codex 公开", { mentions: [g.at] } as never);
  await flush();
  assert.deepEqual(ws.frames.map((f) => f.packet.cursor), [ok.seq]);
  assert.equal((await g.get(`/listen?cursor=${start}&wait=0&format=json`)).body.trigger.seq, ok.seq);
  assert.ok(hidden.seq < ok.seq);
});
