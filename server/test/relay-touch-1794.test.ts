import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope, Project } from "@hx-aioa/protocol";
import { CTX_STREAM_TAG, STREAM_TAG_PREFIX } from "../src/ctx/stream";
import { CtxService } from "../src/ctx/service";
import { handleCtx } from "../src/ctx/route";
import { relayOpen } from "../src/ctx/relay";
import { ctxView, touchedOf } from "../src/store-pending";
import { removeMessage } from "../src/recall";
import { resolveEvent } from "../src/api-events";
import { setReaction } from "../src/reactions";
import { BASE, OWNER_UID, chatCore } from "./chat-core";

// #1794 群尾巴收尾: 外接读到的一条变了 (只改时间也算) 而流里不再推它时, Hub 给读副本推作废, 副本命中才和直读 Hub 逐字节相同。
// 原来只有改消息推 room+seq: 进度卡同状态走一步 (只留内存, 读时盖上), 进行中的卡原地写, 落定 (流按游标去重), 换新 seq 的覆盖 (旧号还在副本窗口里),
// 撤回 / 收起 / 撤通知 (不走 pipeline) 都改了 Hub 读到的样子却一帧不推, 副本最多 10 分钟答旧的 (议题详情 json 的 ts 旧约 50 秒就是这样看到的)
const WS = "w:team";
const G1 = "1001";
const ROUTE = { action: "push", channels: ["ws"], reason: "测试" } as const;
const proj = (id: string): Project => ({ id, workspace: WS, name: id, access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });

async function setup() {
  const t = chatCore(["u_in", "u_b"]);
  const socks = new Map<string, WebSocket[]>();
  const host = { acceptWebSocket(ws: WebSocket, tags: string[]) { for (const g of tags) socks.set(g, [...(socks.get(g) ?? []), ws]); }, getWebSockets: (g?: string) => socks.get(g ?? "") ?? [] };
  const ctx = new CtxService(t.sql, host as never, () => t.core);
  const hub = { of: () => ({ bases: () => [] }), push: { get: () => ({ ov: 1 }) }, live: { server: () => "hxoad/2.31.28" } };
  Object.assign(t.core, { ctx, l2a: { on: () => false, get: () => hub, publish: () => undefined }, config: { settings: async () => ({}) }, presence: { sent() {}, polled() {}, typed() {} } });
  if (!(t.core as { files?: unknown }).files) Object.assign(t.core, { files: { track: async () => undefined } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.core.sockets.onTouched = (room, ev) => ctx.stream.touched(room, ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of ["u_in", "u_b"]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj("j:a"));
  t.projects.place(G1, "j:a", 0);
  const by = (uid: string) => ({ source: { id: `user:${uid}`, name: uid, type: "user" }, by: uid }) as never;
  const post = (data: Record<string, unknown>, extra: Record<string, unknown> = {}, opt: Record<string, unknown> = {}) =>
    t.core.pipeline.fromInput({ kind: "event", channel: G1, data: { severity: "info", ...data }, ...extra } as never, by("u_b"), ROUTE, opt as never);
  const r = await ctx.store.issue("u_in", { kind: "local", name: "Codex", scope: { kind: "project", id: "j:a" }, perms: ["read", "listen", "send"] as never, ttlMs: 9e9 });
  const read = async (p: string) => {
    const url = new URL(`${BASE}/api/v1/ctx${p}`);
    return (await handleCtx(t.core, new Request(url, { headers: { Authorization: `Bearer ${r.token}` } }), url)).text();
  };
  const ws = { frames: [] as Record<string, any>[] } as WebSocket & { frames: Record<string, any>[] };
  const o = await relayOpen(t.core, r.grant, new URL(`${BASE}/api/v1/ctx/stream?relay=1`));
  let att: object = { ...o.att, ctx: r.grant.id, stream: {}, relay: true };
  Object.assign(ws, { send: (x: string) => void ws.frames.push(JSON.parse(x)), close() {}, deserializeAttachment: () => att, serializeAttachment: (x: object) => void (att = x) });
  host.acceptWebSocket(ws, [CTX_STREAM_TAG, STREAM_TAG_PREFIX + r.grant.id, ...o.relay!.tags]);
  const sub = await o.open({}, "ws");
  assert.ok(typeof sub !== "string");
  await ctx.stream.attach(ws, sub, await t.core.store.head(), true, !!o.relay!.attach);
  const flush = () => new Promise((z) => setTimeout(z, 20));
  // 一步之后: Hub 读到的有没有变, 推了哪些帧 (去掉 ts)
  const step = async (act: () => Promise<unknown>) => {
    const page = `/messages?room=${G1}&limit=5&format=json`;
    const before = await read(page);
    await flush();
    const n = ws.frames.length;
    await act();
    await flush();
    const frames = ws.frames.slice(n).map((f) => (f.t === "ctx_stream" ? { t: f.t, seqs: f.events.map((e: { seq: number }) => e.seq) } : { ...f, ts: undefined }));
    return { changed: (await read(page)) !== before, frames, dirty: frames.filter((f) => f.t === "ctx_relay_dirty") };
  };
  await post({ title: "开头" });
  return { t, post, step };
}

const room = (seq?: number) => ({ t: "ctx_relay_dirty", what: "room", room: G1, ...(seq ? { seq } : {}), ts: undefined });

test("#1794 进度卡同状态走一步 (只改时间也算): 推 room+seq", async () => {
  const { post, step } = await setup();
  const prog = (title: string, ts?: number) => post({ title, progress: { state: "working" } }, { dedupeKey: "hxoa-card:x", ...(ts ? { ts } : {}) });
  const open = await prog("进度 1");
  const same = await step(() => prog("进度 1", Date.now() + 120_000));
  assert.ok(same.changed, "Hub 读到的 ts 变了");
  assert.deepEqual(same.dirty, [room(open.seq)]);
  assert.deepEqual((await step(() => prog("进度 2"))).dirty, [room(open.seq)]);
  // 换状态是换新 seq 的覆盖: 流里推新的, 旧号也作废 (旧号还在副本窗口里)
  const moved = await step(() => post({ title: "进度 2", progress: { state: "done" } }, { dedupeKey: "hxoa-card:x" }));
  assert.deepEqual(moved.dirty, [room(open.seq)]);
  assert.equal(moved.frames[0]!.t, "ctx_stream");
});

test("#1794 进行中的卡: 内存一步, 原地写, 落定都推这条", async () => {
  const { post, step } = await setup();
  const card = (state: string, n: number) => ({ title: "…", card: { state, parts: Array.from({ length: n }, (_, i) => ({ type: "text", text: `段 ${i}` })) } });
  const key = { dedupeKey: "turn:k" };
  const open = await post(card("going", 1), key);
  for (const opt of [{}, { durable: true }]) {
    const s = await step(() => post(card("going", 2 + Object.keys(opt).length), { ...key, ts: Date.now() + 60_000 * (2 + Object.keys(opt).length) }, opt));
    assert.ok(s.changed);
    assert.deepEqual(s.dirty, [room(open.seq)], JSON.stringify(opt));
  }
  // 落定原地写记 rev: 流事件的 cursor 是旧 seq, 副本按游标丢掉, 只能靠这一帧
  const done = await step(() => post({ title: "完", card: { state: "done", parts: [{ type: "text", text: "完" }] } }, key, { settle: true }));
  assert.ok(done.changed);
  assert.deepEqual(done.dirty, [room(open.seq)]);
});

test("#1794 不走 pipeline 的改写整群作废; 表情不改外接读到的不推", async () => {
  const { t, post, step } = await setup();
  const a = await post({ title: "撤回我" });
  const r1 = await step(() => removeMessage(t.core, { owner: true } as never, a.seq, "delete"));
  assert.ok(r1.changed);
  assert.deepEqual(r1.dirty, [room()]);
  const b = await post({ title: "收起我" });
  assert.deepEqual((await step(() => resolveEvent(t.core, b.id))).dirty, [room()]);
  const c = await post({ title: "点个赞" });
  const r3 = await step(() => setReaction(t.core, { owner: true }, c.seq, "👍", true));
  assert.equal(r3.changed, false);
  assert.deepEqual(r3.dirty, []);
});

test("#1794 touchedOf: 外接读到的一样不推, 只改 ts 或正文推这条, 换新 seq 推旧号", () => {
  const ev = { id: "e1", seq: 7, ts: 1000, kind: "event", channel: G1, source: { id: "user:u_b", name: "u_b" }, priority: "normal", data: { title: "一", severity: "info" } } as unknown as Envelope;
  assert.equal(touchedOf(null, ev), null);
  assert.equal(touchedOf(ev, { ...ev, route: { action: "push", channels: ["ws"], reason: "x" } } as Envelope), null, "路由不进外接读");
  assert.equal(touchedOf(ev, { ...ev, ts: 2000 })?.seq, 7);
  assert.equal(touchedOf(ev, { ...ev, data: { title: "二", severity: "info" } } as Envelope)?.seq, 7);
  assert.equal(touchedOf(ev, { ...ev, seq: 9 })?.seq, 7);
  assert.notEqual(ctxView(ev), ctxView({ ...ev, deleted: { at: 1, seq: 7, mode: "recall" } } as Envelope));
});

// 订阅一分钟一重算 (SUB_TTL): relay 订阅不带 rooms, 读得到的群是推到哪个群才补进来的 (widen); 重算后的新订阅还是空的,
// 原来拿它和旧订阅比, 每分钟把推过的群全当成 "读不到了", 推 room + topics 整群作废, 副本的议题页与群尾巴一分钟一丢
test("#1794 订阅过期重算: 读得到的群没变不推 room / topics", async () => {
  const { post, step } = await setup();
  const real = Date.now;
  try {
    Date.now = () => real() + 61_000;
    const r = await step(() => post({ title: "过了一分钟" }));
    assert.deepEqual(r.dirty.filter((f) => f.what === "room" || f.what === "topics" || f.what === "scope"), []);
    assert.deepEqual(r.frames.filter((f) => f.t === "ctx_stream").length, 1, "新消息照常进流");
  } finally {
    Date.now = real;
  }
});

test("#1794 订阅过期重算: 群真读不到了照旧推那个群的 room / topics", async () => {
  const { t, post, step } = await setup();
  t.chats.patchChat(G1, { ctx: false }); // 群主关了外接读
  const real = Date.now;
  try {
    Date.now = () => real() + 61_000;
    const r = await step(() => post({ title: "关了外接以后" }));
    assert.deepEqual(r.dirty.filter((f) => f.what === "room" || f.what === "topics"), [room(), { t: "ctx_relay_dirty", what: "topics", room: G1, ts: undefined }]);
  } finally {
    Date.now = real;
  }
});
