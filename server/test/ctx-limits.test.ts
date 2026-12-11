import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxMention, type Project } from "@hx-aioa/protocol";
import { handleCtx } from "../src/ctx/route";
import { CtxService } from "../src/ctx/service";
import { BASE, OWNER_UID, chatCore } from "./chat-core";

// #321: search 单独限流并少读行, 过期令牌清理, 查询串令牌只给 WS, 处理中
const WS = "w:team";
const G1 = "1001";
const G2 = "1002";
const ISSUER = "u_in";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const SEARCH_PER_MIN = 10;
const WORKING_TTL_S = 120;
const DAY = 86_400_000;
const proj = (id: string): Project => ({ id, workspace: WS, name: id, access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });
const tick = () => new Promise((r) => setImmediate(r));

function setup() {
  const t = chatCore([ISSUER]);
  const sockets: unknown[] = [];
  const host = { acceptWebSocket() {}, getWebSockets: () => sockets as WebSocket[] };
  const ctx = new CtxService(t.sql, host, () => t.core);
  const typing = new Map<string, { id: string; ttl?: number }[]>();
  const presence = {
    polled() {},
    typed: (ch: string, id: string, _name: string, _now?: number, ttl?: number) => typing.set(ch, [...(typing.get(ch) ?? []).filter((x) => x.id !== id), { id, ttl }]),
    sent: (ch: string, id: string) => typing.set(ch, (typing.get(ch) ?? []).filter((x) => x.id !== id)),
  };
  Object.assign(t.core, { ctx, presence, config: { settings: async () => ({}) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.joinWorkspace(WS, ISSUER, "member");
  t.projects.ensureProject(proj("j:a"));
  t.projects.place(G1, "j:a", 0);
  t.projects.place(G2, "j:a", 1);
  const say = (ch: string, text: string, mentions?: string[]) =>
    t.core.pipeline.fromInput({ kind: "event", channel: ch, ...(mentions ? { mentions } : {}), data: { title: text, severity: "normal" } } as never, { source: { id: `user:${ISSUER}`, name: ISSUER, type: "user" }, by: ISSUER } as never, ROUTE_ROOM);
  const req = async (token: string, method: string, path: string, body?: unknown, headers: Record<string, string> = { Authorization: `Bearer ${token}` }) => {
    const url = new URL(BASE + "/api/v1/ctx" + path);
    const res = await handleCtx(t.core, new Request(url, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) }), url);
    const text = await res.text();
    return { status: res.status, body: (text && (res.headers.get("Content-Type") ?? "").includes("json") ? JSON.parse(text) : null) as Record<string, any> };
  };
  const grant = (perms: ("read" | "listen" | "send")[] = ["read", "listen", "send"], ttlDays = 90) => ctx.store.issue(ISSUER, { kind: "local", name: "Codex", scope: { kind: "project", id: "j:a" }, perms, ttlMs: ttlDays * 86_400_000 });
  return { ...t, ctx, say, req, grant, typing, sockets };
}

test("search 只读到够用的行: 从新往旧扫, 凑够 limit 就停, 结果仍是最新的 limit 条", async () => {
  const t = setup();
  const g = await t.grant();
  for (let i = 0; i < 150; i++) await t.say(i % 2 ? G1 : G2, `alpha ${i}`);
  const exec = t.sql.exec.bind(t.sql);
  let rows = 0;
  t.sql.exec = ((q: string, ...b: unknown[]) => {
    const r = exec(q, ...b);
    if (/\bFROM ev\b/.test(q)) rows += r.toArray().length;
    return r;
  }) as typeof t.sql.exec;
  const r = await t.req(g.token, "GET", "/search?q=alpha&limit=5&format=json");
  t.sql.exec = exec;
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.messages.map((m: { text: string }) => m.text), [145, 146, 147, 148, 149].map((i) => `alpha ${i}`));
  assert.ok(rows <= 60, `读了 ${rows} 行`);
});

test("search 单独限流, 不占其他接口的额度", async () => {
  const t = setup();
  const g = await t.grant();
  await t.say(G1, "alpha");
  for (let i = 0; i < SEARCH_PER_MIN; i++) assert.equal((await t.req(g.token, "GET", "/search?q=alpha&format=json")).status, 200);
  assert.equal((await t.req(g.token, "GET", "/search?q=alpha&format=json")).status, 429);
  assert.equal((await t.req(g.token, "GET", "/me")).status, 200);
});

test("过期令牌: 群内列表跳过, 每天的清理删掉", async () => {
  const t = setup();
  const old = await t.grant(undefined, 1);
  const live = await t.grant();
  const later = Date.now() + 2 * DAY;
  assert.equal(t.ctx.store.prune(later), 1);
  assert.equal(t.ctx.store.grant(old.grant.id), null);
  assert.ok(t.ctx.store.grant(live.grant.id));
  assert.equal(t.ctx.store.prune(later), 0);
});

test("?token= 只在 WS 握手时认, 普通接口与长轮询要用 Authorization 头", async () => {
  const t = setup();
  const g = await t.grant();
  const q = `token=${g.token}`;
  assert.equal((await t.req(g.token, "GET", `/me?${q}`, undefined, {})).status, 401);
  assert.equal((await t.req(g.token, "GET", `/listen?wait=0&${q}`, undefined, {})).status, 401);
  // 测试里没有休眠宿主之外的 WebSocketPair, 认证通过后才会走到 WS 分支
  const ws = await t.req(g.token, "GET", `/listen?${q}`, undefined, { Upgrade: "websocket" }).catch((e: Error) => ({ status: 0, err: e }));
  assert.notEqual(ws.status, 401);
});

test("处理中: 触发包送达即标记, working 续期 / 清除, 回帖清除", async () => {
  const t = setup();
  const g = await t.grant();
  const me = ctxMention(g.grant.id);
  const head = t.store.head();
  await t.say(G1, "@Codex 看下", [me]);
  assert.equal(t.typing.get(G1)?.length ?? 0, 0, "没人在听时不标记");
  const got = await t.req(g.token, "GET", `/listen?cursor=${head}&wait=0&format=json`);
  assert.ok(got.body.trigger);
  await tick();
  assert.deepEqual(t.typing.get(G1), [{ id: me, ttl: WORKING_TTL_S * 1000 }]);
  const off = await t.req(g.token, "POST", "/working", { room: G1, on: false });
  assert.deepEqual(off.body, { ok: true, ttl: 0 });
  assert.equal(t.typing.get(G1)?.length, 0);
  const on = await t.req(g.token, "POST", "/working", { room: G1 });
  assert.deepEqual(on.body, { ok: true, ttl: WORKING_TTL_S });
  await tick();
  assert.equal(t.typing.get(G1)?.length, 1);
  await t.req(g.token, "POST", "/send", { room: G1, text: "好了" });
  assert.equal(t.typing.get(G1)?.length, 0);
  assert.equal((await t.req(g.token, "POST", "/working", { room: "nope" })).status, 403);
  const noRead = await t.grant(["listen"]);
  assert.equal((await t.req(noRead.token, "POST", "/working", { room: G1 })).status, 403);
});
