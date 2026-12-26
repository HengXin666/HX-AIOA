import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_READ_NOTES_HEADER, CTX_READ_UNTIL_HEADER, CTX_RELAY_FALLBACK_HEADER, CTX_RELAY_TTL_S, CTX_SEARCH_LANES_HEADER, CTX_SEARCH_NOTES_HEADER, CTX_SEARCH_SCAN_HEADER, CTX_TOPIC_ROOM_HEADER, ctxMention, type CtxScope, type Envelope, type Project } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { handleCtx } from "../src/ctx/route";
import { attachListen, listenSub, listenTag } from "../src/ctx/listen";
import { CTX_STREAM_TAG, STREAM_TAG_PREFIX, subFor } from "../src/ctx/stream";
import { CTX_RELAY_TAG } from "../src/ctx/stream-hub";
import { relayOpen } from "../src/ctx/relay";
import { editMessage } from "../src/edit";
import { pushPData } from "../src/plugins/notify";
import { setReaction } from "../src/reactions";
import { routeKey } from "../src/sql-meter-day";
import { viaWorker } from "./listen-held";
import { memSql } from "./sql";
import { GrantWsStore } from "../src/hxoa/grant-ws";
import { MappingStore } from "../src/hxoa/mapping";
import { BASE, OWNER_UID, chatCore } from "./chat-core";

// #1409: hxoad 读副本的连接 (/ctx/stream?relay=1) 同一条 WS 收流, listen 预设的触发 (带全文) 与 dirty 帧; 范围与送达照旧在 CF 判
const WS = "w:team";
const G1 = "1001";
const G2 = "1002";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const proj = (id: string): Project => ({ id, workspace: WS, name: id, access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });
type Fake = WebSocket & { frames: Record<string, any>[]; closed?: { code: number; reason: string } };

function setup(hosts: { name: string; base: string }[] = [], server = "hxoad/2.31.16") {
  const t = chatCore(["u_in", "u_b"]);
  const socks = new Map<string, WebSocket[]>();
  const host = {
    acceptWebSocket(ws: WebSocket, tags: string[]) {
      for (const tag of tags) socks.set(tag, [...(socks.get(tag) ?? []), ws]);
    },
    getWebSockets: (tag?: string) => socks.get(tag ?? "") ?? [],
  };
  const ctx = new CtxService(t.sql, host as never, () => t.core);
  const typed: string[] = [];
  const hub = { of: () => ({ bases: () => hosts.map((h, i) => ({ id: `c${i}`, name: h.name, base: `${h.base}/` })) }), push: { get: () => ({ ov: 1 }) }, live: { server: () => server } };
  const l2a = { on: () => hosts.length > 0, get: () => hub, publish: () => undefined };
  Object.assign(t.core, { ctx, l2a, config: { settings: async () => ({}) }, presence: { sent() {}, polled() {}, typed: (room: string) => void typed.push(room) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of ["u_in", "u_b"]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj("j:a"));
  t.projects.place(G1, "j:a", 0);
  const say = (uid: string, text: string, extra: Partial<Envelope> = {}, channel = G1) =>
    t.core.pipeline.fromInput({ kind: "event", channel, data: { title: text, severity: "normal" }, ...extra } as never, { source: { id: `user:${uid}`, name: uid, type: "user" }, by: uid }, ROUTE_ROOM);
  const grant = async (perms = ["read", "listen", "send"], scope: CtxScope = { kind: "project", id: "j:a" }, uid = "u_in") => {
    const r = await ctx.store.issue(uid, { kind: "local", name: "Codex", scope, perms: perms as never, ttlMs: 90 * 86_400_000 });
    const get = async (path: string, headers: Record<string, string> = {}) => {
      const url = new URL(`${BASE}/api/v1/ctx${path}`);
      const res = await handleCtx(t.core, new Request(url, { headers: { Authorization: `Bearer ${r.token}`, ...headers } }), url);
      const text = await res.text();
      return { status: res.status, text, headers: res.headers, body: (text.startsWith("{") ? JSON.parse(text) : null) as Record<string, any> };
    };
    // 经 Worker 的一问: 带 wait 的长轮询在 Worker 里等, DO 里只有一条可休眠 WS
    const wget = async (path: string) => {
      const res = await viaWorker(t.core, new URL(`${BASE}/api/v1/ctx${path}`), new Headers({ Authorization: `Bearer ${r.token}` }));
      const text = await res.text();
      return { status: res.status, text, headers: res.headers, body: (text.startsWith("{") ? JSON.parse(text) : null) as Record<string, any> };
    };
    return { ...r, at: ctxMention(r.grant.id), get, wget };
  };
  /** 照 streamRoute 的 relay 分支接一条读副本连接 (测试里没有 WebSocketPair, 标签与触发照 relayOpen 给的接)。 */
  const relayWs = async (g: Awaited<ReturnType<typeof grant>>, cursor: number, ro = false): Promise<Fake> => {
    const s = { frames: [] as Record<string, any>[] } as Fake;
    Object.assign(s, {
      send: (x: string) => void s.frames.push(JSON.parse(x)),
      close: (code: number, reason: string) => void (s.closed = { code, reason }),
      deserializeAttachment: () => ({ ctx: g.grant.id, stream: {}, relay: true }),
    });
    const o = await relayOpen(t.core, g.grant, new URL(`${BASE}/api/v1/ctx/stream?relay=1${ro ? "&ro=1" : ""}`));
    host.acceptWebSocket(s, [CTX_STREAM_TAG, STREAM_TAG_PREFIX + g.grant.id, ...o.relay!.tags]);
    const sub = await o.open({}, "ws");
    assert.ok(typeof sub !== "string");
    await ctx.stream.attach(s, sub, cursor, true, !!o.relay!.attach);
    o.relay!.attach?.(s, cursor);
    return s;
  };
  return { ...t, ctx, say, grant, relayWs, typed };
}

const flush = () => new Promise((r) => setTimeout(r, 20));
const kinds = (s: Fake) => s.frames.map((f) => f.t);

test("relay 连接: hello 标 relay, 先补发积压的流与触发 (触发带全文 text), 之后实时的各推一次", async () => {
  const t = setup();
  const g = await t.grant();
  const start = (await t.core.store.head());
  const old = await t.say("u_in", "@Codex 早先的", { mentions: [g.at] } as never);
  const ws = await t.relayWs(g, start);
  await flush();
  assert.equal(ws.frames[0]!.t, "ctx_stream_hello");
  assert.equal(ws.frames[0]!.relay, true);
  // #21337: ctx.stream.match 没有切面, 副本可照 core 规则答带过滤的流
  assert.equal(ws.frames[0]!.matchCore, true);
  const trig = ws.frames.filter((f) => f.t === "ctx_trigger");
  assert.deepEqual(trig.map((f) => f.packet.cursor), [old.seq]);
  assert.match(trig[0]!.text, /^cursor=\d+/);
  assert.ok(ws.frames.some((f) => f.t === "ctx_stream" && f.events.some((e: { seq: number }) => e.seq === old.seq)));
  const plain = await t.say("u_b", "普通消息");
  const live = await t.say("u_in", "@Codex 现在的", { mentions: [g.at] } as never);
  await flush();
  const after = ws.frames.slice(ws.frames.findIndex((f) => f.t === "ctx_trigger") + 1);
  assert.deepEqual(after.filter((f) => f.t === "ctx_trigger").map((f) => f.packet.cursor), [live.seq]);
  assert.deepEqual(after.filter((f) => f.t === "ctx_stream").flatMap((f) => f.events.map((e: { seq: number }) => e.seq)), [plain.seq, live.seq]);
});

test("只有读副本收下的触发: 记送达不亮处理中 (Agent 取走前); CLI 直接监听的照旧亮", async () => {
  const t = setup();
  const g = await t.grant();
  await t.relayWs(g, (await t.core.store.head()));
  await t.say("u_in", "@Codex 先放副本", { mentions: [g.at] } as never);
  await flush();
  assert.deepEqual(t.typed, []);
  const pending = g.wget(`/listen?cursor=${(await t.core.store.head())}&wait=5&format=json`);
  await flush();
  await t.say("u_in", "@Codex 有人在听", { mentions: [g.at] } as never);
  await pending;
  await flush();
  assert.deepEqual(t.typed, [G1]);
});

test("dirty 帧: 插件数据只给同一颁发人, 议题与已有消息变了只给读得到那个群的", async () => {
  const t = setup();
  const mine = await t.grant();
  const other = await t.grant(["read", "listen"], { kind: "room", channel: G2 }, "u_b");
  const a = await t.relayWs(mine, (await t.core.store.head()));
  const b = await t.relayWs(other, (await t.core.store.head()));
  await flush();
  pushPData(t.core, "u_in", "todo", "items", 3);
  t.ctx.stream.dirty("topics", { room: G1 });
  t.ctx.stream.dirty("room", { room: G1 });
  await flush();
  assert.deepEqual(a.frames.filter((f) => f.t === "ctx_relay_dirty").map((f) => [f.what, f.room]), [["pdata", undefined], ["topics", G1], ["room", G1]]);
  assert.deepEqual(kinds(b).filter((k) => k === "ctx_relay_dirty"), []);
});

test("#1680 精确失效: 改消息推 room 带 seq; 表情与回合临时帧不改外接读到的内容, 不推; dirty 帧带议题", async () => {
  const t = setup();
  t.core.sockets.onTouched = (room, ev) => t.ctx.stream.touched(room, ev);
  const g = await t.grant();
  const ws = await t.relayWs(g, await t.core.store.head());
  const m = await t.say(OWNER_UID, "原文");
  await flush();
  const dirty = () => ws.frames.filter((f) => f.t === "ctx_relay_dirty").map(({ ts: _ts, ...f }) => f);
  await setReaction(t.core, { owner: true }, m.seq, "👍", true);
  t.core.sockets.toEvAudience(m, { t: "turn", channel: G1, turns: [] });
  await flush();
  assert.deepEqual(dirty(), [], "表情与回合临时帧不作废");
  await editMessage(t.core, { owner: true }, m.seq, { text: "改后" });
  t.ctx.stream.dirty("topics", { room: G1, topic: 42 });
  await flush();
  assert.deepEqual(dirty(), [
    { t: "ctx_relay_dirty", what: "room", room: G1, seq: m.seq },
    { t: "ctx_relay_dirty", what: "topics", room: G1, topic: 42 },
  ]);
});

test("relay 只走 WS; 没有 read 的不给, 没有 listen 的要副本带 ro=1; 普通流不受影响", async () => {
  const t = setup();
  const g = await t.grant();
  assert.equal((await g.get("/stream?relay=1&wait=0")).status, 400);
  const ro = await t.grant(["read", "send", "dispatch"]);
  assert.equal((await ro.get("/stream?relay=1", { Upgrade: "websocket" })).status, 403, "旧副本不带 ro=1 照旧 403");
  assert.equal((await (await t.grant(["listen", "send"])).get("/stream?relay=1&ro=1", { Upgrade: "websocket" })).status, 403, "没有 read 带 ro=1 也不给");
  const open = await relayOpen(t.core, ro.grant, new URL(`${BASE}/api/v1/ctx/stream?relay=1&ro=1`));
  assert.deepEqual(open.relay, { tags: [CTX_RELAY_TAG] }, "不打 listen 标签, 不接触发");
  const s = await g.get(`/stream?cursor=${(await t.core.store.head())}&wait=0`);
  assert.equal(s.status, 200);
  assert.deepEqual(s.body.events, []);
});

test("直连谁: 颁发人推送登记过的 hxoad, 去掉末尾斜杠, 带缓存期; hxoa 没开给空", async () => {
  const on = setup([{ name: "vps", base: "https://hxoa.example" }]);
  const g = await on.grant(["read"]);
  const r = await g.get("/relay");
  assert.deepEqual(r.body, { hosts: [{ name: "vps", base: "https://hxoa.example" }], ttlS: CTX_RELAY_TTL_S });
  const off = setup();
  assert.deepEqual((await (await off.grant(["read", "listen"])).get("/relay")).body, { hosts: [], ttlS: CTX_RELAY_TTL_S });
});

test("#1730 直连谁按副本答不答得了: 没有 read 的给空; 没有 listen 的只给心跳报 ro 版本起的 hxoad, 没心跳当旧", async () => {
  const VPS = [{ name: "vps", base: "https://hxoa.example" }];
  const relay = async (server: string, perms: string[]) => (await (await setup(VPS, server).grant(perms)).get("/relay")).body;
  assert.equal((await relay("hxoad/2.31.16", ["send", "listen"])).hosts.length, 0, "没有 read");
  assert.equal((await relay("hxoad/2.31.15", ["read", "send", "dispatch"])).hosts.length, 0, "旧 hxoad 答不了无 listen");
  assert.equal((await relay("hxoad/2.31.15", ["read", "send"])).ttlS, CTX_RELAY_TTL_S, "旧版照常存");
  assert.deepEqual(await relay("", ["read", "send"]), { hosts: [], ttlS: 600 }, "没收到过心跳: 不给, 缓存期短");
  assert.equal((await relay("hxoad/2.31.16", ["read", "send", "dispatch"])).hosts.length, 1);
  assert.equal((await relay("hxoad/2.31.15", ["read", "listen"])).hosts.length, 1, "有 listen 的不看版本");
});

test("#1730 无 listen 的 relay 连接: hello 标 listen: false, 收流与 dirty 帧, 不收触发; 吊销照样断", async () => {
  const t = setup();
  const g = await t.grant(["read", "send", "dispatch"]);
  const ws = await t.relayWs(g, await t.core.store.head(), true);
  await flush();
  assert.equal(ws.frames[0]!.t, "ctx_stream_hello");
  assert.equal(ws.frames[0]!.listen, false);
  const live = await t.say("u_in", "@Codex 有人叫你", { mentions: [g.at] } as never);
  await flush();
  assert.equal(ws.frames.filter((f) => f.t === "ctx_trigger").length, 0, "触发要 listen");
  assert.ok(ws.frames.some((f) => f.t === "ctx_stream" && f.events.some((e: { seq: number }) => e.seq === live.seq)), "流同普通 ctx/stream, 只要 read");
  t.ctx.store.update({ ...t.ctx.store.grant(g.grant.id)!, name: "Codex 二号" });
  await flush();
  assert.equal(ws.frames.filter((f) => f.t === "ctx_relay_dirty" && f.what === "me").length, 1);
  const lws = await t.relayWs(await t.grant(), await t.core.store.head());
  await flush();
  assert.equal(lws.frames[0]!.listen, undefined, "有 listen 的 hello 不带");
  t.ctx.revoked(g.grant.id);
  assert.ok(ws.closed, "吊销关掉");
});

test("#21337 搜索回应带扫描记录 (凑满 limit / 扫到底, 读了几行, 最早命中), 单个议题带所在的群; 回落原因进计量入口", async () => {
  const t = setup();
  const g = await t.grant();
  const a = await t.say("u_in", "部署 CF 完成");
  await t.say("u_b", "别的话");
  const b = await t.say("u_b", "再部署一次");
  const all = await g.get("/search?q=部署");
  assert.equal(all.status, 200);
  assert.match(all.headers.get(CTX_SEARCH_SCAN_HEADER) ?? "", new RegExp(`^end=floor; read=3; oldest=${a.ts}; scoped=0; until=0$`));
  const one = await g.get("/search?q=部署&limit=1");
  assert.match(one.headers.get(CTX_SEARCH_SCAN_HEADER) ?? "", new RegExp(`^end=limit; read=\\d+; oldest=${b.ts}; scoped=0; until=0$`));
  const card = await t.say("u_in", "议题卡");
  const id = card.seq;
  t.core.chats.topics.put({ id, room: G1, status: "open", title: "读副本", card: { goal: "", refs: [] }, links: [], by: "user:u_in", at: 1, last: 1, count: 0, collected: [] });
  const page = await g.get(`/topics/${id}?format=json`);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get(CTX_TOPIC_ROOM_HEADER), G1);
  const req = (why: string) => new Request(`${BASE}/api/v1/ctx/search`, { headers: { "User-Agent": "hxoad-relay/2.32.0", [CTX_RELAY_FALLBACK_HEADER]: why } });
  assert.equal(routeKey("GET /api/v1/ctx/search", req("miss_dirty")), "GET /api/v1/ctx/search · 副本 · 回落 miss_dirty");
  assert.equal(routeKey("GET /api/v1/ctx/search", req("Bad-Value 1")), "GET /api/v1/ctx/search · 副本");
});

test("#1529 有任务群的搜索也给副本: 每群明细, 任务群到期时刻, 要记跨群读的群; 任务群变了推 tasks; 副本上行 ctx_relay_read 照记跨群读", async () => {
  const t = setup();
  t.projects.place(G2, "j:a", 1);
  const g = await t.grant();
  const ws = await t.relayWs(g, (await t.core.store.head()));
  const a = await t.say("u_in", "部署 一");
  await t.say("u_b", "部署 二", {}, G2);
  await flush();
  ws.frames.length = 0;
  t.ctx.store.noteCause(g.grant.id, G1, { seq: a.seq, hop: 0 });
  await flush();
  assert.deepEqual(ws.frames.filter((f) => f.t === "ctx_relay_dirty").map((f) => f.what), ["tasks"]);
  const r = await g.get("/search?q=部署");
  assert.equal(r.status, 200);
  const scan = r.headers.get(CTX_SEARCH_SCAN_HEADER) ?? "";
  assert.match(scan, /scoped=0; until=\d+$/);
  assert.ok(Number(/until=(\d+)/.exec(scan)![1]) > Date.now());
  const lanes = (r.headers.get(CTX_SEARCH_LANES_HEADER) ?? "").split(",").sort();
  assert.deepEqual(lanes, [`${G1}:1:1:x`, `${G2}:1:1:x`].sort());
  assert.equal(r.headers.get(CTX_SEARCH_NOTES_HEADER), G2);
  const before = t.ctx.store.reads(g.grant.id, G1, 0, Date.now() + 1).length;
  await t.ctx.stream.relayIn(ws, JSON.stringify({ t: "ctx_relay_read", what: "search", q: "部署", rooms: [G2, G1, "9999"] }));
  const rows = t.ctx.store.reads(g.grant.id, G1, 0, Date.now() + 1);
  assert.equal(rows.length, before + 1);
  assert.deepEqual([rows.at(-1)!.room, rows.at(-1)!.what], [G2, '搜索 "部署"']);
  // 不是副本连接, 或帧不对: 不记
  await t.ctx.stream.relayIn(ws, "{bad");
  assert.equal(t.ctx.store.reads(g.grant.id, G1, 0, Date.now() + 1).length, before + 1);
});

test("#1557 有任务群的单个议题与群尾巴也给副本: 群, 到期时刻, 要记跨群读的群; 任务群没变不再推 tasks; ctx_relay_read topic 与 messages 照记", async () => {
  const t = setup();
  t.projects.place(G2, "j:a", 1);
  const g = await t.grant();
  const ws = await t.relayWs(g, (await t.core.store.head()));
  const a = await t.say("u_in", "任务");
  const card = await t.say("u_b", "议题卡", {}, G2);
  t.core.chats.topics.put({ id: card.seq, room: G2, status: "open", title: "读副本", card: { goal: "", refs: [] }, links: [], by: "user:u_b", at: 1, last: 1, count: 0, collected: [] });
  await flush();
  ws.frames.length = 0;
  t.ctx.store.noteCause(g.grant.id, G1, { seq: a.seq, hop: 0 });
  t.ctx.store.noteCause(g.grant.id, G1, { seq: a.seq, hop: 1 });
  await flush();
  assert.deepEqual(ws.frames.filter((f) => f.t === "ctx_relay_dirty").map((f) => f.what), ["tasks"], "任务群没变的第二次不推");
  const page = await g.get(`/topics/${card.seq}?format=json`);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get(CTX_TOPIC_ROOM_HEADER), G2);
  assert.ok(Number(page.headers.get(CTX_READ_UNTIL_HEADER)) > Date.now());
  assert.equal(page.headers.get(CTX_READ_NOTES_HEADER), G2);
  const tail = await g.get(`/messages?room=${G1}`);
  assert.ok(Number(tail.headers.get(CTX_READ_UNTIL_HEADER)) > Date.now());
  assert.equal(tail.headers.get(CTX_READ_NOTES_HEADER), null, "读的就是任务群, 不记跨群读");
  const n = t.ctx.store.reads(g.grant.id, G1, 0, Date.now() + 1).length;
  await t.ctx.stream.relayIn(ws, JSON.stringify({ t: "ctx_relay_read", what: "topic", q: "", rooms: [G2] }));
  await t.ctx.stream.relayIn(ws, JSON.stringify({ t: "ctx_relay_read", what: "messages", q: "", rooms: [G2] }));
  await t.ctx.stream.relayIn(ws, JSON.stringify({ t: "ctx_relay_read", what: "other", q: "", rooms: [G2] }));
  const rows = t.ctx.store.reads(g.grant.id, G1, 0, Date.now() + 1);
  assert.deepEqual(rows.slice(n).map((r) => [r.room, r.what]), [[G2, "读议题"], [G2, "读消息"]]);
  // 没有任务群: 只给群, 不给到期与跨群读
  const t2 = setup();
  const g2 = await t2.grant();
  const c2 = await t2.say("u_in", "卡");
  t2.core.chats.topics.put({ id: c2.seq, room: G1, status: "open", title: "x", card: { goal: "", refs: [] }, links: [], by: "user:u_in", at: 1, last: 1, count: 0, collected: [] });
  const p2 = await g2.get(`/topics/${c2.seq}`);
  assert.equal(p2.headers.get(CTX_TOPIC_ROOM_HEADER), G1);
  assert.equal(p2.headers.get(CTX_READ_UNTIL_HEADER), null);
});

// 群议题 #22727: ctx/me 取自的数据写了才推 dirty me; 令牌行只认进 ctx/me 的字段, 只给那把
test("dirty me: 令牌名字 / 权限变了只推给那把的副本; 只改 used 不推; 映射这类算不清的推给全部", async () => {
  const t = setup();
  const mine = await t.grant();
  const other = await t.grant(["read", "listen"], { kind: "room", channel: G2 }, "u_b");
  const a = await t.relayWs(mine, await t.core.store.head());
  const b = await t.relayWs(other, await t.core.store.head());
  await flush();
  const me = (s: Fake) => s.frames.filter((f) => f.t === "ctx_relay_dirty" && f.what === "me").length;
  t.ctx.store.update({ ...t.ctx.store.grant(mine.grant.id)!, used: Date.now() + 1 });
  await flush();
  assert.deepEqual([me(a), me(b)], [0, 0], "只改 used 不推");
  t.ctx.store.update({ ...t.ctx.store.grant(mine.grant.id)!, name: "Codex 二号" });
  t.ctx.store.update({ ...t.ctx.store.grant(mine.grant.id)!, perms: ["read", "listen"] });
  await flush();
  assert.deepEqual([me(a), me(b)], [2, 0], "只给那把");
  t.ctx.stream.dirty("me", {});
  await flush();
  assert.deepEqual([me(a), me(b)], [3, 1], "不带令牌的推给全部");
});

test("dirty me: 直授工作区与连接令牌按令牌回调; 内容没变不推, 按工作区删只推被删的那几把 (#1794)", () => {
  const calls: (string | undefined)[] = [];
  const sql = memSql();
  const ws = new GrantWsStore(sql);
  const maps = new MappingStore(sql);
  ws.onWrite = maps.onWrite = (g) => void calls.push(g);
  const item = { key: "k1", conn: "c1", ws: "a", name: "A", host: "h", path: "/a" };
  ws.set("g1", "u1", []);
  ws.set("g1", "u1", [item]);
  ws.set("g1", "u1", [item]);
  ws.set("g4", "u1", [item]);
  ws.drop("g2");
  ws.dropWs("c1", "a");
  ws.dropWs("c1", "a");
  const m = { id: "m1", scope: { kind: "room", channel: G1 }, owner: "u1", created: 1, binds: [{ conn: "c1", ws: "a" }] } as never;
  maps.put(m);
  maps.put(m);
  maps.put({ ...(m as object), binds: [{ conn: "c1", ws: "b" }] } as never);
  assert.equal(maps.clear({ kind: "room", channel: "nope" }), false);
  maps.link({ grant: "g3", conn: "c1", tok: "t1" }, "u1");
  maps.unlink("g3");
  assert.deepEqual(calls.slice(0, 2), ["g1", "g4"]);
  assert.deepEqual(calls.slice(2, 4).sort(), ["g1", "g4"]);
  assert.deepEqual(calls.slice(4), [undefined, undefined, "g3", "g3"]);
  assert.equal(maps.get({ kind: "room", channel: G1 })?.binds[0]?.ws, "b");
});

// #1744: 引用链与回合结果给副本所在的群 (有任务群时不给, 副本不存); 一条回复推 dirty turn 带它回复的那条, 进不进流都推
test("#1744 引用链回应带群, 有任务群时不带; 回复推 dirty turn", async () => {
  const t = setup();
  const g = await t.grant();
  const ws = await t.relayWs(g, await t.core.store.head());
  const root = await t.say("u_in", "根");
  const th = await g.get(`/thread/${root.seq}?format=json`);
  assert.equal(th.status, 200);
  assert.equal(th.headers.get(CTX_TOPIC_ROOM_HEADER), G1);
  const txt = await g.get(`/thread/${root.seq}`);
  assert.equal(txt.headers.get(CTX_TOPIC_ROOM_HEADER), G1);
  await t.say("u_b", "回复", { reply: { seq: root.seq, id: root.id, src: "user:u_in", text: "根" } });
  await flush();
  const dirty = ws.frames.filter((f) => f.t === "ctx_relay_dirty").map(({ ts: _ts, ...f }) => f);
  assert.deepEqual(dirty, [{ t: "ctx_relay_dirty", what: "turn", room: G1, seq: root.seq }]);
  t.ctx.store.noteCause(g.grant.id, G1, { seq: root.seq, hop: 0 });
  const guarded = await g.get(`/thread/${root.seq}?format=json`);
  assert.equal(guarded.status, 200);
  assert.equal(guarded.headers.get(CTX_TOPIC_ROOM_HEADER), null, "有任务群: 读防护随任务群变, 副本不存");
});

// #1794: 读副本按页增量: relay_model=1 的 json 回应带窗口与同文本格式逐字节相同的 text; 流事件带原始消息, 不进流的 row 帧带 seq
test("#1794 议题页与群尾巴给副本页模型, 流事件带 msg, row 帧带 seq", async () => {
  const t = setup();
  const g = await t.grant();
  const ws = await t.relayWs(g, await t.core.store.head());
  await flush();
  assert.equal(ws.frames[0]!.model, true);
  for (let i = 0; i < 4; i++) await t.say(i % 2 ? "u_in" : "u_b", `第 ${i} 条\n多行 ${"长".repeat(i * 3)}`);
  const text = await g.get(`/messages?room=${G1}&limit=3`);
  const model = await g.get(`/messages?room=${G1}&limit=3&format=json&relay_model=1`);
  assert.equal(model.body.relay.text, text.text);
  assert.equal(model.body.relay.limit, 3);
  assert.equal(model.body.relay.window.length, 3);
  assert.ok(model.body.relay.window.every((w: { seq: number; m?: { seq: number } }) => w.m?.seq === w.seq));
  const plain = await g.get(`/messages?room=${G1}&limit=3&format=json`);
  assert.equal(plain.body.relay, undefined);
  // 给不了页模型的 (带 before) 照文本格式回, 副本照旧整份存
  const anchored = await g.get(`/messages?room=${G1}&limit=3&before=2&format=json&relay_model=1`);
  assert.equal(anchored.text, (await g.get(`/messages?room=${G1}&limit=3&before=2`)).text);
  ws.frames.length = 0;
  const live = await t.say("u_b", "新来的");
  await flush();
  const ev = ws.frames.find((f) => f.t === "ctx_stream")!.events[0];
  assert.equal(ev.seq, live.seq);
  assert.equal(ev.msg.seq, live.seq);
  assert.equal(ev.msg.text, "新来的");
});

test("#1794 议题页的页模型带卡片前缀; 按流补页逐条与 Hub 文本相同 (副本对拍样本)", async () => {
  const t = setup();
  const g = await t.grant();
  const ws = await t.relayWs(g, await t.core.store.head());
  const card = await t.say("u_in", "议题卡");
  const id = card.seq;
  t.core.chats.topics.put({ id, room: G1, status: "open", title: "页模型", card: { goal: "压回落", refs: [] }, links: [], by: "user:u_in", at: 1, last: 1, count: 0, collected: [] });
  const inTopic = (uid: string, text: string, extra: Partial<Envelope> = {}) => t.say(uid, text, { topic: id, ...extra } as never);
  const first = await inTopic("u_b", "第一条");
  await inTopic("u_in", "第二条 " + "很长".repeat(40));
  const text = await g.get(`/topics/${id}?limit=3`);
  const model = await g.get(`/topics/${id}?limit=3&format=json&relay_model=1`);
  assert.equal(text.status, 200);
  assert.equal(model.body.relay.prefix + model.body.relay.text, text.text);
  // 对拍样本: 之后每来一条 (含回复引用, 群流里的, 多行), 记流里的 msg 与 Hub 此刻的议题页 / 群尾巴文本
  const msgModel = await g.get(`/messages?room=${G1}&limit=4&format=json&relay_model=1`);
  const fullModel = await g.get(`/messages?room=${G1}&limit=6&max_chars=0&format=json&relay_model=1`);
  const steps: { msg?: unknown; inTopic: boolean; topic: string; messages: string; full: string }[] = [];
  const sends: [string, string, Partial<Envelope>, boolean][] = [
    ["u_b", "第三条", {}, true],
    ["u_in", "回复第一条", { reply: { seq: first.seq, id: first.id, src: "user:u_b", text: "第一条" } }, true],
    ["u_b", "群里的\n两行", {}, false],
    ["u_in", "第五条 " + "字".repeat(30), {}, true],
    ["u_b", "群里又一条", {}, false],
    ["u_in", "超长 " + "满".repeat(13_000), {}, false],
    ["u_b", "再超长 " + "溢".repeat(12_000), {}, false],
    ["u_in", "收尾", {}, false],
  ];
  for (const [uid, txt, extra, topic] of sends) {
    ws.frames.length = 0;
    await (topic ? inTopic(uid, txt, extra) : t.say(uid, txt, extra));
    await flush();
    const ev = ws.frames.find((f) => f.t === "ctx_stream")?.events[0];
    steps.push({ msg: ev?.msg, inTopic: topic, topic: (await g.get(`/topics/${id}?limit=3`)).text, messages: (await g.get(`/messages?room=${G1}&limit=4`)).text, full: (await g.get(`/messages?room=${G1}&limit=6&max_chars=0`)).text });
  }
  assert.ok(steps.every((s) => s.msg));
  if (process.env.RELAY_FIXTURE) (await import("node:fs")).writeFileSync(process.env.RELAY_FIXTURE, JSON.stringify({ topic: model.body.relay, topicId: id, messages: msgModel.body.relay, full: fullModel.body.relay, room: G1, steps }, null, 1));
});

// #1794 第四片: 议题范围令牌读群尾巴走 topicsBefore; relay_model=2 的副本也拿页模型 (带 topics), 流只推这些议题里的, 群流的只推 row 帧 (不带 topic)
test("#1794 议题范围令牌的群尾巴: relay_model=2 给带 topics 的页模型, 1 照旧文本; 按流补页与 Hub 文本相同 (副本对拍样本)", async () => {
  const t = setup();
  const card = await t.say("u_in", "议题卡");
  const id = card.seq;
  t.core.chats.topics.put({ id, room: G1, status: "open", title: "议题范围", card: { goal: "群尾巴", refs: [] }, links: [], by: "user:u_in", at: 1, last: 1, count: 0, collected: [] });
  const g = await t.grant(["read", "listen", "send"], { kind: "room", channel: G1, topic: id });
  const ws = await t.relayWs(g, await t.core.store.head());
  await flush();
  const inTopic = (uid: string, text: string, extra: Partial<Envelope> = {}) => t.say(uid, text, { topic: id, ...extra } as never);
  await t.say("u_b", "群流里的, 议题范围看不到");
  const first = await inTopic("u_b", "第一条");
  await inTopic("u_in", "第二条 " + "很长".repeat(40));
  const text = await g.get(`/messages?room=${G1}&limit=4`);
  assert.ok(!text.text.includes("群流里的"), "议题范围只读议题里的");
  const old = await g.get(`/messages?room=${G1}&limit=4&format=json&relay_model=1`);
  assert.equal(old.body, null, "旧副本 (relay_model=1) 照旧拿文本");
  assert.equal(old.text, text.text);
  const model = await g.get(`/messages?room=${G1}&limit=4&format=json&relay_model=2`);
  assert.equal(model.body.relay.text, text.text);
  assert.deepEqual(model.body.relay.topics, [id]);
  // 窗口只有议题里的 (含令牌接入时发进议题的那条), 群流里的与议题卡不在
  assert.ok(model.body.relay.window.length >= 2 && model.body.relay.window.every((w: { seq: number; m?: { text: string } }) => w.seq > first.seq - 1 && w.m && !w.m.text.includes("群流里的")));
  // 带 before 等给不了页模型的照文本格式回
  const anchored = await g.get(`/messages?room=${G1}&limit=4&before=1&format=json&relay_model=2`);
  assert.equal(anchored.body, null);
  const fullModel = await g.get(`/messages?room=${G1}&limit=6&max_chars=0&format=json&relay_model=2`);
  // 议题详情 json (第四片): 页模型回应去掉最后的 relay 就是不带 relay_model 的 json 回应, 副本据此从没补过页的页模型答 --json 读
  const topicModel = await g.get(`/topics/${id}?limit=3&max_chars=0&format=json&relay_model=2`);
  const topicJson = await g.get(`/topics/${id}?limit=3&max_chars=0&format=json`);
  const { relay: _relay, ...topicRest } = topicModel.body;
  assert.ok(_relay);
  assert.equal(JSON.stringify(topicRest), topicJson.text);
  assert.ok(topicModel.text.endsWith(`,"relay":${JSON.stringify(_relay)}}`), "relay 是最后一个键");
  // 不是议题范围的令牌 relay_model=2 照旧给群流页模型 (不带 topics)
  const wide = await t.grant();
  assert.equal((await wide.get(`/messages?room=${G1}&limit=4&format=json&relay_model=2`)).body.relay.topics, undefined);
  const steps: { frames: unknown[]; messages: string; full: string; anchor: string }[] = [];
  const sends: [string, string, Partial<Envelope>, boolean][] = [
    ["u_b", "第三条", {}, true],
    ["u_in", "回复第一条", { reply: { seq: first.seq, id: first.id, src: "user:u_b", text: "第一条" } }, true],
    ["u_b", "群里的\n两行", {}, false],
    ["u_in", "第五条 " + "字".repeat(30), {}, true],
    ["u_b", "超长 " + "满".repeat(13_000), {}, true],
    ["u_in", "群里又一条", {}, false],
    ["u_in", "收尾", {}, true],
  ];
  for (const [uid, txt, extra, topic] of sends) {
    ws.frames.length = 0;
    const ev = await (topic ? inTopic(uid, txt, extra) : t.say(uid, txt, extra));
    await flush();
    const frames = ws.frames.filter((f) => f.t === "ctx_stream" || (f.t === "ctx_relay_dirty" && f.what === "row"));
    if (topic) assert.equal(frames.find((f) => f.t === "ctx_stream")?.events[0].msg.seq, ev.seq, "议题里的进流, 带 msg");
    else assert.deepEqual(frames.map(({ ts: _ts, ...f }) => f), [{ t: "ctx_relay_dirty", what: "row", room: G1, seq: ev.seq }], "群流的只推 row 帧, 不带 topic");
    steps.push({ frames, messages: (await g.get(`/messages?room=${G1}&limit=4`)).text, full: (await g.get(`/messages?room=${G1}&limit=6&max_chars=0`)).text, anchor: (await g.get(`/messages?room=${G1}&anchor=${ev.seq}&limit=3&max_chars=0`)).text });
  }
  if (process.env.RELAY_FIXTURE_TOPICS) (await import("node:fs")).writeFileSync(process.env.RELAY_FIXTURE_TOPICS, JSON.stringify({ messages: model.body.relay, full: fullModel.body.relay, room: G1, topicId: id, topicBody: topicModel.text, topicJson: topicJson.text, steps }, null, 1));
});

// #1849: 取到的行里有撤回的 (撤回占了取数名额), 副本按页补时窗口条数对不上 Hub; 这时不给页模型, 副本照旧整份存
test("#1849 议题页与议题范围群尾巴取到撤回行时不给页模型", async () => {
  const t = setup();
  const card = await t.say("u_in", "议题卡");
  const id = card.seq;
  t.core.chats.topics.put({ id, room: G1, status: "open", title: "撤回", card: { goal: "撤回", refs: [] }, links: [], by: "user:u_in", at: 1, last: 1, count: 0, collected: [] });
  const inTopic = (text: string) => t.say("u_b", text, { topic: id } as never);
  await inTopic("一");
  const two = await inTopic("二");
  await inTopic("三");
  await t.core.store.put({ ...two, seq: 0, deleted: { at: Date.now(), seq: two.seq, mode: "recall" } } as Envelope);
  const scoped = await t.grant(["read", "listen", "send"], { kind: "room", channel: G1, topic: id });
  const reads: [string, Awaited<ReturnType<typeof t.grant>>][] = [[`/topics/${id}?limit=3`, await t.grant()], [`/messages?room=${G1}&limit=3`, scoped]];
  for (const [path, g] of reads) {
    const model = await g.get(`${path}&format=json&relay_model=2`);
    // 副本照 limit 补页: 窗口 + 新的一条, 超出 limit 去最早的; 与 Hub 之后的窗口比
    const win: number[] = model.body?.relay?.window.map((w: { seq: number }) => w.seq) ?? [];
    const live = await inTopic("四");
    const after = await g.get(`${path}&format=json&relay_model=2`);
    const hub: number[] | undefined = after.body?.relay?.window.map((w: { seq: number }) => w.seq);
    if (model.body?.relay && hub) assert.deepEqual([...win, live.seq].slice(-3), hub, `${path}: 给了页模型就要补得对`);
    assert.equal(model.body?.relay, undefined, `${path}: 取到撤回行不给页模型`);
    await t.core.store.put({ ...live, seq: 0, deleted: { at: Date.now(), seq: live.seq, mode: "recall" } } as Envelope);
  }
});
