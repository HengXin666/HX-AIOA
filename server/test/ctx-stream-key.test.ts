import assert from "node:assert/strict";
import { test } from "node:test";
import { LEGACY_CHAT_MSG, MENTION_AGENT_PREFIX, PROTOCOL_VERSION, compatOf, ctxStreamKeyId, deprecatedCompat, type CtxStreamBatch, type Envelope } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { handleCtx } from "../src/ctx/route";
import { keyMe, subForKey } from "../src/ctx/key-stream";
import { CTX_STREAM_TAG } from "../src/ctx/stream";
import { Registry } from "../src/registry";
import { BASE, chatCore } from "./chat-core";

// #1195: 群密钥订 /ctx/stream; 范围是 key 的读群白名单, 不造外接令牌; 删 key 即断; 旧 role=chat 的 ev 帧不发给它
const G1 = "1001";
const G2 = "1002";
const G3 = "1003";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;

async function setup() {
  const t = chatCore(["u_b"]);
  const socks = new Map<string, WebSocket[]>();
  const host = {
    acceptWebSocket(ws: WebSocket, tags: string[]) {
      for (const tag of tags) socks.set(tag, [...(socks.get(tag) ?? []), ws]);
    },
    getWebSockets: (tag?: string) => socks.get(tag ?? "") ?? [],
  };
  const ctx = new CtxService(t.sql, host as never, () => t.core);
  const registry = new Registry(t.sql, (id) => ctx.stream.keyGone(id));
  const listening: string[][] = [];
  Object.assign(t.core, { ctx, registry, config: { settings: async () => ({}) } });
  Object.assign(t.core.presence, { listenerChanged: (reads: string[]) => void listening.push(reads) });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  for (const g of [G1, G2, G3]) t.chats.patchChat(g, { title: `群 ${g}` });
  const say = (ch: string, text: string, extra: Partial<Envelope> = {}, src = { id: "user:u_b", name: "u_b", type: "user" }) =>
    t.core.pipeline.fromInput({ kind: "event", channel: ch, data: { title: text, severity: "normal" }, ...extra } as never, { source: src, by: "u_b" }, ROUTE_ROOM);
  const { info, key } = await registry.createKey({ name: "巡群", scopes: ["events:read", "messages:send"], channels: [G1, G2], sourceId: "agent:k1" } as never);
  const get = async (q: string, cred = key, path = "/api/v1/ctx/stream") => {
    const url = new URL(`${BASE}${path}${q}`);
    const res = await handleCtx(t.core, new Request(url, { headers: { Authorization: `Bearer ${cred}` } }), url);
    const text = await res.text();
    return { status: res.status, body: (text.startsWith("{") ? JSON.parse(text) : null) as CtxStreamBatch };
  };
  const fakeWs = (att: Record<string, unknown>) => {
    const s = { frames: [] as Record<string, any>[], closed: undefined as { code: number } | undefined };
    return Object.assign(s, {
      send: (x: string) => void s.frames.push(JSON.parse(x)),
      close: (code: number) => void (s.closed = { code }),
      deserializeAttachment: () => att,
    }) as unknown as WebSocket & typeof s;
  };
  return { ...t, ctx, host, registry, info, key, get, say, fakeWs, listening };
}

const flush = () => new Promise((r) => setTimeout(r, 20));

test("群密钥长轮询: 只收读群白名单里的群, @ 它的标 mentionsMe, 新消息叫醒", async () => {
  const t = await setup();
  const start = await t.core.store.head();
  const a = await t.say(G1, "一");
  await t.say(G3, "不在白名单");
  const m = await t.say(G2, "@它", { mentions: [MENTION_AGENT_PREFIX + t.info.id] });
  const r = await t.get(`?cursor=${start}&wait=0`);
  assert.equal(r.status, 200);
  assert.deepEqual(
    r.body.events.map((e) => [e.seq, e.room, e.mentionsMe]),
    [
      [a.seq, G1, false],
      [m.seq, G2, true],
    ],
  );
  assert.equal(r.body.events[0]!.roomTitle, `群 ${G1}`);
  const p = t.get(`?cursor=${r.body.cursor}&wait=5`);
  await flush();
  await t.say(G3, "还是看不到");
  await flush();
  const x = await t.say(G1, "来了");
  assert.deepEqual(
    (await p).body.events.map((e) => e.seq),
    [x.seq],
  );
});

test("群密钥越界: 订白名单外的群 403; 没有读权限, 认不出的 key 401; 别的 /ctx 接口不认群密钥", async () => {
  const t = await setup();
  assert.equal((await t.get(`?room=${G3}&wait=0`)).status, 403);
  assert.equal((await t.get(`?room=${G1}&wait=0`)).status, 200);
  assert.equal((await t.get("?wait=0", `${t.key}x`)).status, 401);
  const send = await t.registry.createKey({ name: "只发", scopes: ["messages:send"], channels: [G1] } as never);
  assert.equal((await t.get("?wait=0", send.key)).status, 401);
  assert.equal((await t.get("", t.key, "/api/v1/ctx/rooms")).status, 401);
});

test("群密钥 WS: 先补发再实时, 只推白名单里的群; 删 key 即断, 长轮询给 401", async () => {
  const t = await setup();
  const start = await t.core.store.head();
  const old = (await t.say(G1, "旧")).seq;
  const k = keyMe(t.core, t.info.id)!;
  const sub = await subForKey(t.core, k.me, k.uid, {}, "ws");
  assert.ok(typeof sub !== "string");
  const id = ctxStreamKeyId(t.info.id);
  const ws = t.fakeWs({ ctx: id, keyId: t.info.id, role: "chat", reads: [G1, G2], stream: {} });
  t.host.acceptWebSocket(ws, [CTX_STREAM_TAG, `${CTX_STREAM_TAG}:${id}`]);
  await t.ctx.stream.attach(ws, sub, start);
  await t.say(G3, "看不到");
  const live = (await t.say(G2, "实时")).seq;
  await flush();
  assert.equal(ws.frames[0]!.t, "ctx_stream_hello");
  assert.deepEqual(
    ws.frames.filter((f) => f.t === "ctx_stream").flatMap((f) => f.events.map((e: { seq: number }) => e.seq)),
    [old, live],
  );
  const p = t.get(`?wait=5`);
  await flush();
  t.registry.deleteKey(t.info.id);
  assert.equal(ws.closed?.code, 4401);
  assert.equal((await p).status, 401);
});

test("群密钥 WS 休眠醒来: 按附件里的 key 重算, key 没了就断", async () => {
  const t = await setup();
  const id = ctxStreamKeyId(t.info.id);
  const ok = t.fakeWs({ ctx: id, stream: {} });
  t.host.acceptWebSocket(ok, [CTX_STREAM_TAG]);
  const x = await t.say(G1, "一");
  await flush();
  assert.deepEqual(
    ok.frames.flatMap((f) => f.events.map((e: { seq: number }) => e.seq)),
    [x.seq],
  );
  // 绕过删 key 的通知 (模拟休眠期间删的): 只能靠重算发现
  t.sql.exec("DELETE FROM apikey WHERE id = ?", t.info.id);
  const gone = t.fakeWs({ ctx: id, stream: {} });
  t.host.acceptWebSocket(gone, [CTX_STREAM_TAG]);
  await t.say(G1, "二");
  await flush();
  assert.equal(gone.closed?.code, 4401);
});

test("订全局流的群密钥算 presence 的在监听, 但不再收 role=chat 的 ev 帧", async () => {
  const t = await setup();
  const viaCtx = t.connect({ role: "chat", member: true, keyId: t.info.id, reads: [G1], ctx: ctxStreamKeyId(t.info.id) });
  const legacy = t.connect({ role: "chat", keyId: "old", reads: [G1] });
  assert.equal(t.core.sockets.listeners(G1).length, 2);
  assert.deepEqual(t.core.sockets.chatSockets(t.info.id), [viaCtx]);
  await t.say(G1, "一");
  assert.equal(viaCtx.frames.filter((f) => f.t === "ev").length, 0);
  assert.equal(legacy.frames.filter((f) => f.t === "ev").length, 1);
});

test("role=chat 握手的档位: 兼容的升到 update 带废弃说明, floor 照旧", () => {
  const ok = deprecatedCompat(compatOf(undefined, PROTOCOL_VERSION), LEGACY_CHAT_MSG);
  assert.deepEqual([ok.level, ok.msg], ["update", LEGACY_CHAT_MSG]);
  assert.equal(deprecatedCompat(compatOf(1, 9), LEGACY_CHAT_MSG).level, "floor");
});
