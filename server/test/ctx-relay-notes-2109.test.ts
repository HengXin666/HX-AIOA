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
    const o = await relayOpen(t.core, g.grant, new URL(`${BASE}/api/v1/ctx/stream?relay=1${ro ? "&ro=1" : ""}`));
    let att: object = { ...o.att, ctx: g.grant.id, stream: {}, relay: true }; // 附件可写 (#2033 任务群基线)
    Object.assign(s, {
      send: (x: string) => void s.frames.push(JSON.parse(x)), close: (code: number, reason: string) => void (s.closed = { code, reason }),
      deserializeAttachment: () => att, serializeAttachment: (x: object) => void (att = x),
    });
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

// #2109: 新副本把命中有任务群的读攒进每分钟一帧的 ctx_relay_quota.notes, 每条带读的时刻; Hub 照那个时刻记 (夹在 5 分钟内), 旧帧照认
test("#2109 ctx_relay_quota 带 notes: 一帧几条读照各自时刻记跨群读; 读不到的群, 任务群本身, 认不出的种类不记; 时刻夹住; 没 reads 也认", async () => {
  const t = setup();
  t.projects.place(G2, "j:a", 1);
  const g = await t.grant();
  const ws = await t.relayWs(g, await t.core.store.head());
  const a = await t.say("u_in", "任务");
  await flush();
  t.ctx.store.noteCause(g.grant.id, G1, { seq: a.seq, hop: 0 });
  await flush();
  const now = Date.now();
  const n = t.ctx.store.reads(g.grant.id, G1, 0, now + 60_000).length;
  const notes = [
    { what: "topic", q: "", rooms: [G2], at: now - 30_000 },
    { what: "messages", q: "", rooms: [G2, G1, "9999"], at: now - 10_000 },
    { what: "search", q: "部署", rooms: [G2], at: now - 60 * 60_000 },
    { what: "other", q: "", rooms: [G2], at: now },
  ];
  await t.ctx.stream.relayIn(ws, JSON.stringify({ t: "ctx_relay_quota", notes }));
  const rows = t.ctx.store.reads(g.grant.id, G1, 0, Date.now() + 60_000).slice(n);
  assert.equal(rows.length, 3);
  assert.deepEqual(new Set(rows.map((r) => r.what)), new Set(["读议题", "读消息", '搜索 "部署"']));
  assert.ok(rows.every((r) => r.room === G2), "任务群本身与读不到的群不记");
  const at = (w: string) => rows.find((r) => r.what === w)!.at;
  assert.equal(at("读议题"), now - 30_000, "照读的时刻记");
  assert.equal(at("读消息"), now - 10_000);
  assert.ok(at('搜索 "部署"') >= now - 5 * 60_000 && at('搜索 "部署"') <= Date.now(), "太早的夹到 5 分钟前");
  // 旧副本的 ctx_relay_read 照旧认
  await t.ctx.stream.relayIn(ws, JSON.stringify({ t: "ctx_relay_read", what: "topic", q: "", rooms: [G2] }));
  assert.equal(t.ctx.store.reads(g.grant.id, G1, 0, Date.now() + 60_000).length, n + 4);
});

test("#2109 notes 不越权: 别的令牌的连接只记它自己的任务群, 读不到的群不记", async () => {
  const t = setup();
  const g = await t.grant(["read", "listen"], { kind: "room", channel: G1 });
  const ws = await t.relayWs(g, await t.core.store.head());
  const a = await t.say("u_in", "任务");
  await flush();
  t.ctx.store.noteCause(g.grant.id, G1, { seq: a.seq, hop: 0 });
  await flush();
  await t.ctx.stream.relayIn(ws, JSON.stringify({ t: "ctx_relay_quota", reads: [], notes: [{ what: "topic", q: "", rooms: [G2], at: Date.now() }] }));
  assert.equal(t.ctx.store.reads(g.grant.id, G1, 0, Date.now() + 1).length, 0, "范围外的群不记");
});
