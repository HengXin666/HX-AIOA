import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_HEADER_CURSOR, ctxMention, ctxSourceId, type CtxFilter, type CtxGrant, type CtxScope, type Envelope, type Project } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { HEADER_CTX_ROOM } from "../src/ctx/listen";
import { handleCtx, isCtxSocket } from "../src/ctx/route";
import { BASE, OWNER_UID, call, chatCore, memberWho, ownerWho } from "./chat-core";
import { viaWorker } from "./listen-held";

const WS = "w:team";
const G1 = "1001";
const G2 = "1002";
const G3 = "1003";
const SECRET = "u_secret";
const proj = (id: string, access: Project["access"]): Project => ({ id, workspace: WS, name: id, access, status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;

// 工作区 team: u_in 成员; j:a 工作区可见 (G1, G2), j:b 邀请制 (G3); u_secret 发的话会被过滤器处理
function setup() {
  const t = chatCore(["u_in", SECRET, "u_out"]);
  // 休眠宿主只给 /ctx/listen 经 Worker 的长轮询用 (Worker 代等时 DO 里开一条可休眠 WS)
  const socks = new Map<string, WebSocket[]>();
  const host = { acceptWebSocket: (ws: WebSocket, tags: string[]) => tags.forEach((g) => socks.set(g, [...(socks.get(g) ?? []), ws])), getWebSockets: (tag?: string) => socks.get(tag ?? "") ?? [] };
  const ctx = new CtxService(t.sql, host as never, () => t.core);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.joinWorkspace(WS, "u_in", "member");
  t.projects.ensureProject(proj("j:a", "workspace"));
  t.projects.ensureProject(proj("j:b", "invite"));
  t.projects.place(G1, "j:a", 0);
  t.projects.place(G2, "j:a", 1);
  t.projects.place(G3, "j:b", 0);
  t.chats.patchChat(G1, { title: "后端开发" });
  const say = (ch: string, uid: string, text: string, extra: Partial<Envelope> = {}) =>
    t.core.pipeline.fromInput({ kind: "event", channel: ch, data: { title: text, severity: "normal" }, ...extra } as never, { source: { id: `user:${uid}`, name: uid, type: "user" }, by: uid }, ROUTE_ROOM);
  const grant = async (uid: string, scope: CtxScope, more: Partial<CtxGrant> = {}) => {
    const r = await ctx.store.issue(uid, { kind: "local", name: "Codex", scope, perms: ["read", "listen", "send"], ttlMs: 90 * 86_400_000, ...(more.filter ? { filter: more.filter } : {}) });
    return { ...r, get: (path: string) => req(r.token, "GET", path), wget: (path: string) => req(r.token, "GET", path, undefined, true), post: (path: string, body: unknown) => req(r.token, "POST", path, body) };
  };
  // worker: 照 Worker 发 (带 wait 的 listen 在 Worker 里等)
  const req = async (token: string, method: string, path: string, body?: unknown, worker = false) => {
    const url = new URL(BASE + "/api/v1/ctx" + path);
    const res = worker ? await viaWorker(t.core, url, new Headers({ Authorization: `Bearer ${token}` })) : await handleCtx(t.core, new Request(url, { method, headers: { Authorization: `Bearer ${token}` }, ...(body ? { body: JSON.stringify(body) } : {}) }), url);
    const text = await res.text();
    const type = res.headers.get("Content-Type") ?? "";
    return { status: res.status, headers: res.headers, text, body: (type.includes("json") && text ? JSON.parse(text) : null) as Record<string, any> };
  };
  return { ...t, ctx, say, grant, req };
}

const roomIds = (b: Record<string, any>) => (b.rooms as { room: string }[]).map((r) => r.room).sort();

test("范围 ∩ 颁发账号可见: 子号的项目令牌看不到邀请制项目, 工作区令牌也不行", async () => {
  const t = setup();
  const p = await t.grant("u_in", { kind: "project", id: "j:a" });
  assert.deepEqual(roomIds((await p.get("/rooms?format=json")).body), [G1, G2]);
  const w = await t.grant("u_in", { kind: "workspace", id: WS });
  assert.deepEqual(roomIds((await w.get("/rooms?format=json")).body), [G1, G2]);
  const r = await t.grant("u_in", { kind: "room", channel: G3 });
  assert.deepEqual(roomIds((await r.get("/rooms?format=json")).body), []);
  assert.equal((await r.get(`/messages?room=${G3}`)).status, 403);
  // 主人的工作区令牌看得到全部
  const o = await t.grant(OWNER_UID, { kind: "workspace", id: WS });
  assert.deepEqual(roomIds((await o.get("/rooms?format=json")).body), [G1, G2, G3]);
});

test("颁发: 看不到的范围 403, 重名 409, 只列自己的", async () => {
  const t = setup();
  const post = (uid: string, body: unknown) => call(t.core, CTX_GRANT_ROUTES, memberWho(uid), "POST", "/api/v1/ctx-grants", { kind: "local", ...(body as object) }).catch((e) => ({ status: e.status, body: {} }));
  assert.equal((await post("u_in", { name: "A", scope: { kind: "project", id: "j:b" }, perms: ["read"] })).status, 403);
  const ok = await post("u_in", { name: "A", scope: { kind: "project", id: "j:a" }, perms: ["read"] });
  assert.equal(ok.status, 200);
  assert.match(String(ok.body.token), /^hxc_/);
  assert.equal((ok.body.grant as CtxGrant).expires - (ok.body.grant as CtxGrant).created, 90 * 86_400_000);
  assert.equal((await post("u_in", { name: "A", scope: { kind: "project", id: "j:a" }, perms: ["read"] })).status, 409);
  const mine = await call(t.core, CTX_GRANT_ROUTES, memberWho("u_out"), "GET", "/api/v1/ctx-grants");
  assert.deepEqual(mine.body.grants, []);
});

test("吊销与过期的令牌 401", async () => {
  const t = setup();
  const g = await t.grant("u_in", { kind: "project", id: "j:a" });
  assert.equal((await g.get("/me")).status, 200);
  t.ctx.store.revoke("u_in", g.grant.id);
  assert.equal((await g.get("/me")).status, 401);
  const e = await t.grant("u_in", { kind: "project", id: "j:a" });
  t.ctx.store.update({ ...t.ctx.store.grant(e.grant.id)!, expires: 1 });
  assert.equal((await e.get("/me")).status, 401);
  assert.equal((await t.req("hxc_nope", "GET", "/me")).status, 401);
});

test("群主关掉外接: 列表, 读, 发都不行", async () => {
  const t = setup();
  const g = await t.grant("u_in", { kind: "project", id: "j:a" });
  await t.say(G1, "u_in", "你好");
  t.chats.patchChat(G1, { ctx: false });
  assert.deepEqual(roomIds((await g.get("/rooms?format=json")).body), [G2]);
  assert.equal((await g.get(`/messages?room=${G1}`)).status, 403);
  assert.equal((await g.post("/send", { room: G1, text: "hi" })).status, 403);
});

const FILTER: CtxFilter = { id: "f1", name: "屏蔽", v: 1, rules: [{ when: { from: [SECRET] }, do: "drop" }, { when: { text: "工资" }, do: "mask" }, { when: {}, do: "redact", pattern: "\\d{11}" }] };

test("过滤器在每个出口都执行: messages, thread, bundle, search, 触发包", async () => {
  const t = setup();
  t.ctx.store.saveFilter("u_in", FILTER);
  const g = await t.grant("u_in", { kind: "project", id: "j:a" }, { filter: "f1" });
  const s = await t.say(G1, SECRET, "机密方案 alpha");
  const pay = await t.say(G1, "u_in", "我的工资是多少");
  await t.say(G1, "u_in", "电话 13800001111", { reply: { seq: s.seq, id: s.id, src: SECRET, text: "机密方案 alpha" } } as never);
  const msgs = await g.get(`/messages?room=${G1}&format=json`);
  const texts = (msgs.body.messages as { text: string; quote?: unknown }[]).map((m) => m.text);
  assert.deepEqual(texts, ["[已屏蔽]", "电话 ***"]);
  assert.equal((msgs.body.messages as { quote?: unknown }[])[1]!.quote, undefined);
  const plain = await g.get(`/messages?room=${G1}`);
  assert.ok(!plain.text.includes("alpha") && !plain.text.includes("工资") && !plain.text.includes("13800001111"));
  assert.equal((await g.get(`/thread/${s.seq}`)).status, 404);
  assert.equal((await g.get(`/messages?room=${G1}&anchor=${s.seq}`)).status, 404);
  const th = await g.get(`/thread/${pay.seq}?format=json`);
  assert.ok(!JSON.stringify(th.body).includes("alpha"));
  const card = await t.say(G1, "u_in", "[聊天记录] 后端", { data: { title: "[聊天记录] 后端", severity: "normal", bundle: { from: "后端", count: 2, refs: [s.seq, pay.seq], head: [{ src: SECRET, text: "机密方案 alpha" }, { src: "u_in", text: "我的工资是多少" }] } } } as never);
  const listed = await g.get(`/messages?room=${G1}&format=json`);
  const bcard = (listed.body.messages as { seq: number; bundle?: { count: number; head: { text: string }[] } }[]).find((m) => m.seq === card.seq)!;
  assert.equal(bcard.bundle!.count, 1);
  assert.ok(!JSON.stringify(bcard).includes("alpha"));
  const b = await g.get(`/bundle/${card.seq}?format=json`);
  assert.deepEqual((b.body.messages as { text: string }[]).map((m) => m.text), ["[已屏蔽]"]);
  assert.equal((await g.get("/search?q=alpha&format=json")).body.messages.length, 0);
  assert.equal((await g.get("/search?q=工资&format=json")).body.messages.length, 0);
  assert.equal((await g.get("/search?q=已屏蔽&format=json")).body.messages.length, 2);
  await t.say(G1, "u_in", "@Codex 看看", { mentions: [ctxMention(g.grant.id)] } as never);
  const p = await g.get(`/listen?cursor=0&wait=0&format=json`);
  assert.ok(p.body.trigger);
  assert.ok(!JSON.stringify(p.body).includes("alpha") && !JSON.stringify(p.body).includes("13800001111"));
});

test("只有 @ ctx:<id> 才唤醒长轮询, 其余消息不碰; text 格式带游标与群头", async () => {
  const t = setup();
  const g = await t.grant("u_in", { kind: "project", id: "j:a" });
  const head = t.store.head();
  let settled = false;
  const pending = g.wget(`/listen?cursor=${head}&wait=5`).finally(() => (settled = true));
  await new Promise((r) => setTimeout(r, 10));
  await t.say(G1, "u_in", "普通消息");
  await t.say(G1, "u_in", "@全体", { mentions: ["all", "u_in"] } as never);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(settled, false);
  const hit = await t.say(G1, "u_in", "@Codex 帮忙", { mentions: [ctxMention(g.grant.id)] } as never);
  const res = await pending;
  assert.equal(res.status, 200);
  assert.equal(res.headers.get(CTX_HEADER_CURSOR), String(hit.seq));
  assert.equal(res.headers.get(HEADER_CTX_ROOM), G1);
  assert.match(res.text, /@Codex 帮忙/);
  assert.match(res.text, /普通消息/);
  const idle = await g.get(`/listen?cursor=${hit.seq}&wait=0`);
  assert.equal(idle.status, 204);
  // 范围外的群里 @ 它也不触发
  await t.say(G3, OWNER_UID, "@Codex", { mentions: [ctxMention(g.grant.id)] } as never);
  assert.equal((await g.get(`/listen?cursor=${hit.seq}&wait=0`)).status, 204);
});

test("send: 机器人身份, 引用带 @, 自己发的不回推给自己, 发言加入项目", async () => {
  const t = setup();
  const g = await t.grant("u_in", { kind: "project", id: "j:a" });
  const q = await t.say(G1, "u_in", "@Codex 你来", { mentions: [ctxMention(g.grant.id)] } as never);
  const r = await g.post("/send", { room: G1, text: "收到", reply: q.seq });
  assert.equal(r.status, 200);
  const ev = t.store.bySeq(r.body.seq as number)!;
  assert.equal(ev.source.id, ctxSourceId(g.grant.id));
  assert.equal(ev.source.type, "ctx");
  assert.deepEqual(ev.mentions, ["u_in"]);
  assert.equal(t.projects.projectRole("j:a", "u_in"), "member");
  // 引用自己 (带上自己的 @) 也不触发自己
  const self = await g.post("/send", { room: G1, text: "补充", reply: r.body.seq });
  assert.equal(t.store.bySeq(self.body.seq as number)!.mentions, undefined);
  await t.core.pipeline.fromInput({ kind: "event", channel: G1, mentions: [ctxMention(g.grant.id)], data: { title: "自言自语", severity: "normal" } } as never, { source: { id: ctxSourceId(g.grant.id), name: "Codex", type: "ctx" } }, ROUTE_ROOM);
  const after = await g.get(`/listen?cursor=${q.seq}&wait=0`);
  assert.equal(after.status, 204);
  assert.equal((await g.post("/send", { room: G3, text: "越界" })).status, 403);
});

test("没有主人账号的部署不发外接令牌: 发出去也是 401", async () => {
  const t = setup();
  t.core.users.ownerId = () => "owner";
  const r = await call(t.core, CTX_GRANT_ROUTES, ownerWho, "POST", "/api/v1/ctx-grants", { kind: "local", name: "A", scope: { kind: "workspace", id: WS }, perms: ["read"] }).catch((e) => ({ status: e.status, body: {} }));
  assert.equal(r.status, 409);
  assert.deepEqual(t.ctx.store.grants("owner"), []);
});

test("WS 监听连接发来的帧 (如 ctx_ack) 一律忽略, 不回错误帧", () => {
  const ws = (att: object) => ({ deserializeAttachment: () => att }) as unknown as WebSocket;
  assert.equal(isCtxSocket(ws({ device: "ctx", ctx: "ctx_ab" })), true);
  assert.equal(isCtxSocket(ws({ device: "d1" })), false);
});

test("ctx thread / bundle 按换过号的旧 seq 也取到当前版, 引用链按 id 补上换了号的那条 (#29530)", async () => {
  const t = setup();
  const g = await t.grant("u_in", { kind: "project", id: "j:a" });
  const root = await t.say(G1, "u_in", "原消息");
  const reply = await t.say(G1, "u_in", "回它", { reply: { seq: root.seq, id: root.id, src: "u_in", text: "原消息" } } as never);
  const moved = t.store.put({ ...root, seq: 0, data: { title: "原消息 (改过状态)", severity: "normal" } } as Envelope);
  assert.ok(moved.seq > root.seq);
  const old = await g.get(`/thread/${root.seq}?format=json`);
  assert.equal(old.status, 200, "旧号不再 404");
  assert.equal(old.body.root.seq, moved.seq);
  const th = await g.get(`/thread/${reply.seq}?format=json`);
  assert.deepEqual((th.body.chain as { seq: number }[]).map((m) => m.seq), [moved.seq], "引用链按 id 找到换号后的原消息");
  const card = await t.say(G1, "u_in", "[聊天记录] 后端", { data: { title: "[聊天记录] 后端", severity: "normal", bundle: { from: "后端", count: 1, refs: [reply.seq], head: [] } } } as never);
  const cardNow = t.store.put({ ...card, seq: 0 } as Envelope);
  assert.equal((await g.get(`/bundle/${card.seq}?format=json`)).status, 200);
  assert.equal((await g.get(`/bundle/${cardNow.seq}?format=json`)).status, 200);
});
