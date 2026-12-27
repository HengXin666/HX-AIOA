import assert from "node:assert/strict";
import { test } from "node:test";
import type { Project } from "@hx-aioa/protocol";
import { CTX_STREAM_TAG, STREAM_TAG_PREFIX } from "../src/ctx/stream";
import { CtxService } from "../src/ctx/service";
import { handleCtx } from "../src/ctx/route";
import { relayOpen } from "../src/ctx/relay";
import { BASE, OWNER_UID, chatCore } from "./chat-core";

// #1794 收尾: 群尾巴 json 与 ctx/me 的 head 是全局头, 不进这把令牌流的一条 (别的群) 也推高它; Hub 给读副本推空批把流游标推到这一条,
// 副本命中时 head 补成流游标才与直读相同 (原来副本 head 落后 1-7 个号直到下一次回 Hub)
const WS = "w:team";
const G1 = "1001";
const G2 = "2002";
const ROUTE = { action: "push", channels: ["ws"], reason: "测试" } as const;
const proj = (id: string): Project => ({ id, workspace: WS, name: id, access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });

test("#1794 不进流的一条给读副本推空批, 游标等于直读的 head; 普通流连接不推", async () => {
  const t = chatCore(["u_in", "u_b"]);
  const socks = new Map<string, WebSocket[]>();
  const host = { acceptWebSocket(ws: WebSocket, tags: string[]) { for (const g of tags) socks.set(g, [...(socks.get(g) ?? []), ws]); }, getWebSockets: (g?: string) => socks.get(g ?? "") ?? [] };
  const ctx = new CtxService(t.sql, host as never, () => t.core);
  const hub = { of: () => ({ bases: () => [] }), push: { get: () => ({ ov: 1 }) }, live: { server: () => "hxoad/2.31.30" } };
  Object.assign(t.core, { ctx, l2a: { on: () => false, get: () => hub, publish: () => undefined }, config: { settings: async () => ({}) }, presence: { sent() {}, polled() {}, typed() {} } });
  if (!(t.core as { files?: unknown }).files) Object.assign(t.core, { files: { track: async () => undefined } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of ["u_in", "u_b"]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj("j:a"));
  t.projects.place(G1, "j:a", 0);
  const by = { source: { id: "user:u_b", name: "u_b", type: "user" }, by: "u_b" } as never;
  const post = (channel: string, title: string) => t.core.pipeline.fromInput({ kind: "event", channel, data: { severity: "info", title } } as never, by, ROUTE);
  const r = await ctx.store.issue("u_in", { kind: "local", name: "Codex", scope: { kind: "project", id: "j:a" }, perms: ["read", "listen", "send"] as never, ttlMs: 9e9 });
  const conn = async (relay: boolean, cursor?: number) => {
    const ws = { frames: [] as Record<string, any>[] } as WebSocket & { frames: Record<string, any>[] };
    Object.assign(ws, { send: (x: string) => void ws.frames.push(JSON.parse(x)), close() {}, deserializeAttachment: () => ({ ctx: r.grant.id, stream: {}, ...(relay ? { relay: true } : {}) }) });
    const o = await relayOpen(t.core, r.grant, new URL(`${BASE}/api/v1/ctx/stream?relay=1`));
    host.acceptWebSocket(ws, [CTX_STREAM_TAG, STREAM_TAG_PREFIX + r.grant.id, ...(relay ? o.relay!.tags : [])]);
    const sub = await o.open({}, "ws");
    assert.ok(typeof sub !== "string");
    await ctx.stream.attach(ws, sub, cursor ?? (await t.core.store.head()), relay, relay && !!o.relay!.attach);
    return ws;
  };
  await post(G1, "开头");
  const rel = await conn(true);
  const plain = await conn(false);
  const flush = () => new Promise((z) => setTimeout(z, 20));
  await flush();
  const [n, m] = [rel.frames.length, plain.frames.length];
  const other = await post(G2, "别的群");
  await flush();
  assert.deepEqual(rel.frames.slice(n).filter((f) => f.t === "ctx_stream"), [{ t: "ctx_stream", events: [], cursor: other.seq, head: other.seq }]);
  assert.deepEqual(plain.frames.slice(m), [], "普通流连接不收空批");
  const url = new URL(`${BASE}/api/v1/ctx/messages?room=${G1}&format=json`);
  const page = (await (await handleCtx(t.core, new Request(url, { headers: { Authorization: `Bearer ${r.token}` } }), url)).json()) as { head: number };
  assert.equal(page.head, other.seq, "直读的 head 就是副本收到的流游标");
  // 进流的照旧一条一帧, 不另推空批
  const k = rel.frames.length;
  const mine = await post(G1, "本群");
  await flush();
  const got = rel.frames.slice(k).filter((f) => f.t === "ctx_stream");
  assert.equal(got.length, 1);
  assert.deepEqual(got[0]!.events.map((e: { seq: number }) => e.seq), [mine.seq]);
  // 同类入口: 副本断线重连, 补发的一段全被过滤 (只有别的群) 也推空批, 游标直接到全局头; 普通流连接照旧不推
  const from = await t.core.store.head();
  const far = await post(G2, "断线时别的群");
  const back = await conn(true, from);
  const quiet = await conn(false, from);
  await flush();
  assert.deepEqual(back.frames.filter((f) => f.t === "ctx_stream"), [{ t: "ctx_stream", events: [], cursor: far.seq, head: far.seq }]);
  assert.deepEqual(quiet.frames.filter((f) => f.t === "ctx_stream"), [], "普通流连接补发为空不推");
});
