import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_HEADER_CURSOR, CTX_LISTEN_PRESET, ctxMention, type CtxScope, type Envelope, type Project } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { handleCtx } from "../src/ctx/route";
import { attachListen, HEADER_CTX_HELD, HEADER_CTX_ROOM, listenSub, listenTag } from "../src/ctx/listen";
import { BASE, OWNER_UID, chatCore } from "./chat-core";
import { viaWorker, type HubCalls } from "./listen-held";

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
    const auth = { Authorization: `Bearer ${r.token}` };
    const read = async (res: Response) => {
      const text = await res.text();
      return { status: res.status, headers: res.headers, text, body: (text.startsWith("{") ? JSON.parse(text) : null) as Record<string, any> };
    };
    const get = async (path: string) => {
      const url = new URL(`${BASE}/api/v1/ctx${path}`);
      return read(await handleCtx(t.core, new Request(url, { headers: auth }), url));
    };
    // 经 Worker 的一问: 带 wait 的长轮询在 Worker 里等 (DO 时长)
    const wget = async (path: string, calls?: HubCalls) => read(await viaWorker(t.core, new URL(`${BASE}/api/v1/ctx${path}`), new Headers(auth), calls));
    const getHeld = async (path: string, held: string) => {
      const url = new URL(`${BASE}/api/v1/ctx${path}`);
      return read(await handleCtx(t.core, new Request(url, { headers: { ...auth, [HEADER_CTX_HELD]: held } }), url));
    };
    return { ...r, at: ctxMention(r.grant.id), get, wget, getHeld };
  };
  // Worker 代等的连接此刻有几条开着
  const held = (id: string) => (socks.get(listenTag(id)) ?? []).filter((ws) => (ws as unknown as { readyState: number }).readyState === 1 && (ws.deserializeAttachment() as { held?: boolean } | null)?.held).length;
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
  return { ...t, ctx, say, grant, fakeWs, held };
}

const flush = () => new Promise((r) => setTimeout(r, 20));
// Worker 代等要先问一次 Hub 再开 WS, 负载下 20ms 不够 (CI 红过 0 !== 1); 等到条件成立再往下, 不靠固定睡眠
async function until(ok: () => boolean, what: string, ms = 5000): Promise<void> {
  for (const end = Date.now() + ms; !ok(); await new Promise((r) => setTimeout(r, 5))) if (Date.now() > end) throw new Error(`${ms}ms 内没等到: ${what}`);
}

test("listen = stream 的 mention 预设: 同一条 @ 两边都有且游标相同, 普通消息与 @ 全体两边都没有; 触发包与空闲的旧形状不变", async () => {
  const t = setup();
  const g = await t.grant();
  const start = (await t.core.store.head());
  await t.say("u_b", "普通消息");
  await t.say("u_b", "@全体", { mentions: ["all", "u_in"] } as never);
  const hit = await t.say("u_in", "@Codex 帮忙", { mentions: [g.at] } as never);
  const s = await g.get(`/stream?cursor=${start}&wait=0&mention=1`);
  assert.deepEqual(s.body.events.map((e: { seq: number; mentionsMe: boolean }) => [e.seq, e.mentionsMe]), [[hit.seq, true]]);
  const j = await g.get(`/listen?cursor=${start}&wait=0&format=json`);
  assert.equal(j.status, 200);
  assert.deepEqual(Object.keys(j.body).sort(), ["chain", "context", "cursor", "guard", "trigger"], "本地令牌的触发包多一行护栏 guard (#2492), 别的字段不变");
  assert.equal(j.body.cursor, hit.seq);
  assert.equal(j.body.trigger.seq, hit.seq);
  const txt = await g.get(`/listen?cursor=${start}&wait=0`);
  assert.equal(txt.headers.get(CTX_HEADER_CURSOR), String(hit.seq));
  assert.equal(txt.headers.get(HEADER_CTX_ROOM), G1);
  assert.match(txt.text, /^cursor=\d+/);
  const idle = await g.get(`/listen?cursor=${hit.seq}&wait=0&format=json`);
  assert.deepEqual(idle.body, { idle: true, cursor: (await t.core.store.head()) });
  const none = await g.get(`/listen?cursor=${hit.seq}&wait=0`);
  assert.equal(none.status, 204);
  assert.equal(none.headers.get(CTX_HEADER_CURSOR), String((await t.core.store.head())));
});

test("listen 长轮询在 Worker 里等 (DO 里一条可休眠 WS): @ 它才醒并带回那条, 吊销放掉给空闲", async () => {
  const t = setup();
  const g = await t.grant();
  const pending = g.wget(`/listen?cursor=${(await t.core.store.head())}&wait=5&format=json`);
  await until(() => t.held(g.grant.id) === 1, "Worker 开好代等的 WS");
  assert.equal(t.held(g.grant.id), 1);
  await t.say("u_b", "普通消息");
  await flush();
  assert.equal(t.held(g.grant.id), 1);
  const hit = await t.say("u_in", "@Codex 看下", { mentions: [g.at] } as never);
  assert.equal((await pending).body.trigger.seq, hit.seq);
  assert.equal(t.held(g.grant.id), 0);
  const again = g.wget(`/listen?cursor=${hit.seq}&wait=5&format=json`);
  await until(() => t.held(g.grant.id) === 1, "第二轮代等的 WS");
  t.ctx.revoked(g.grant.id);
  assert.deepEqual((await again).body, { idle: true, cursor: (await t.core.store.head()) });
});

test("经 Worker 的文本长轮询与原来同形: 游标与群头, 送达只记一次, Worker 问 Hub 都不等; 到点回 204 带等完时的游标", async () => {
  const t = setup();
  const g = await t.grant();
  let delivered = 0;
  const was = t.ctx.delivered.bind(t.ctx);
  t.ctx.delivered = (gr, ev) => (delivered++, was(gr, ev));
  const calls: HubCalls = { urls: [], held: [] };
  const pending = g.wget(`/listen?cursor=${(await t.core.store.head())}&wait=5`, calls);
  await until(() => t.held(g.grant.id) === 1, "Worker 开好代等的 WS");
  await t.say("u_b", "普通消息");
  const hit = await t.say("u_in", "@Codex 帮忙", { mentions: [g.at] } as never);
  const res = await pending;
  assert.equal(res.status, 200);
  assert.equal(res.headers.get(CTX_HEADER_CURSOR), String(hit.seq));
  assert.equal(res.headers.get(HEADER_CTX_ROOM), G1);
  assert.match(res.text, /@Codex 帮忙/);
  assert.match(res.text, /普通消息/);
  assert.equal(delivered, 1);
  assert.ok(calls.urls.every((u) => new URL(u).searchParams.get("wait") === "0"));
  assert.deepEqual(calls.held, [null, "ws", null]);
  const idle = g.wget(`/listen?cursor=${hit.seq}&wait=1`);
  await until(() => t.held(g.grant.id) === 1, "到点那一轮代等的 WS");
  await t.say("u_b", "等的时候来的");
  const r = await idle;
  assert.equal(r.status, 204);
  assert.equal(r.headers.get(CTX_HEADER_CURSOR), String((await t.core.store.head())));
  assert.equal(delivered, 1);
});

test("已有触发时 Worker 一问就回, 不开 WS; 首轮的 gap 由 Worker 带给出回应那一问", async () => {
  const t = setup();
  const g = await t.grant();
  const start = (await t.core.store.head());
  const hit = await t.say("u_in", "@Codex 早到的", { mentions: [g.at] } as never);
  const calls: HubCalls = { urls: [], held: [] };
  assert.equal((await g.wget(`/listen?cursor=${start}&wait=5&format=json`, calls)).body.trigger.seq, hit.seq);
  assert.equal(calls.urls.length, 1);
  const gap = await g.getHeld(`/listen?cursor=${hit.seq}&wait=0`, "g");
  assert.equal(gap.status, 204);
  assert.equal(gap.headers.get("X-Ctx-Gap"), "1");
  assert.equal((await g.getHeld(`/listen?cursor=${start}&wait=0&format=json`, "g")).body.gap, true);
});

test("DO 里不再挂长轮询: 直接进 Hub 的 wait=5 马上回空闲", async () => {
  const t = setup();
  const g = await t.grant();
  const at = Date.now();
  assert.deepEqual((await g.get(`/listen?cursor=${(await t.core.store.head())}&wait=5&format=json`)).body, { idle: true, cursor: (await t.core.store.head()) });
  assert.ok(Date.now() - at < 1000);
});

test("listen 的 WS 走 StreamHub 串行链: 先补发积压的触发, 实时的只推一次, 补过的不重推; 吊销关掉", async () => {
  const t = setup();
  const g = await t.grant();
  const start = (await t.core.store.head());
  const old = await t.say("u_in", "@Codex 早先的", { mentions: [g.at] } as never);
  const ws = t.fakeWs(listenTag(g.grant.id));
  const sub = await listenSub(t.core, g.grant, "ws");
  assert.ok(typeof sub !== "string");
  attachListen(t.core, ws, sub, start);
  await until(() => ws.frames.length >= 1, "补发积压的触发");
  await flush();
  assert.deepEqual(ws.frames.map((f) => [f.t, f.packet.cursor]), [["ctx_trigger", old.seq]]);
  await t.say("u_b", "不相干");
  const live = await t.say("u_in", "@Codex 现在的", { mentions: [g.at] } as never);
  await until(() => ws.frames.length >= 2, "实时的触发");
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
  const start = (await t.core.store.head());
  const ws = t.fakeWs(listenTag(g.grant.id));
  const sub = await listenSub(t.core, g.grant, "ws");
  assert.ok(typeof sub !== "string");
  attachListen(t.core, ws, sub, start);
  const hidden = await t.say("u_in", "@Codex 秘密", { mentions: [g.at] } as never);
  await flush();
  assert.equal(ws.frames.length, 0);
  assert.equal((await g.get(`/listen?cursor=${start}&wait=0`)).status, 204);
  const ok = await t.say("u_in", "@Codex 公开", { mentions: [g.at] } as never);
  await until(() => ws.frames.length >= 1, "放行的 @ 推到 WS");
  await flush();
  assert.deepEqual(ws.frames.map((f) => f.packet.cursor), [ok.seq]);
  assert.equal((await g.get(`/listen?cursor=${start}&wait=0&format=json`)).body.trigger.seq, ok.seq);
  assert.ok(hidden.seq < ok.seq);
});
