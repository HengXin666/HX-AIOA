import assert from "node:assert/strict";
import { test } from "node:test";
import { type CtxScope, type EventInput, type Project, type TurnRecord } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { ERR_SCOPE_READ_OFF, scopeLeak } from "../src/ctx/constants";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { handleCtx } from "../src/ctx/route";
import { CtxService } from "../src/ctx/service";
import { BASE, OWNER_UID, call, chatCore, memberWho } from "./chat-core";

// #723: 范围 Agent 按需读别的群; 任务在 B 时读 A 要看得到 B 的人都看得到 A, 群主可关读本群, 跨群读进执行记录
const WS = "w:team";
const ISSUER = "u_in";
const PEER = "u_two";
const [A, B, P] = ["2001", "2002", "3001"];
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const proj = (id: string, access: Project["access"]): Project => ({ id, workspace: WS, name: id, access, status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });

function setup() {
  const t = chatCore([ISSUER, PEER]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) } });
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of [ISSUER, PEER]) t.projects.joinWorkspace(WS, u, "member");
  // A, B 在全工作区可见的项目; P 在只有接入人在的邀请制项目
  t.projects.ensureProject(proj("j:a", "workspace"));
  t.projects.ensureProject(proj("j:b", "invite"));
  t.projects.joinProject("j:b", ISSUER, "member");
  t.projects.place(A, "j:a", 0);
  t.projects.place(B, "j:a", 1);
  t.projects.place(P, "j:b", 0);
  for (const ch of [A, B, P]) t.chats.patchChat(ch, { title: `群${ch}` });
  const post = async (channel: string, text: string) => {
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel });
    const ev = await t.core.pipeline.fromInput(input, { source: { id: `user:${ISSUER}`, name: ISSUER, type: "user" }, by: ISSUER } as never, ROUTE_ROOM);
    return (ev as { seq: number }).seq;
  };
  const grant = async (scope: CtxScope = { kind: "workspace", id: WS }) => {
    const r = await ctx.store.issue(ISSUER, { kind: "cloud-user", name: "Hark", product: "hark", scope, perms: ["read"], ttlMs: 86_400_000 });
    ctx.store.join(ctx.store.grant(r.grant.id)!);
    const get = async (path: string) => {
      const url = new URL(`${BASE}/api/v1/ctx${path}${path.includes("?") ? "&" : "?"}format=json`);
      const res = await handleCtx(t.core, new Request(url, { headers: { Authorization: `Bearer ${r.token}` } }), url);
      return { status: res.status, body: (await res.json()) as Record<string, any> };
    };
    // 它正在群 B 干活: 一次等回调的桥接转发
    const busy = (room: string, seq: number) => ctx.store.bridge({ gid: r.grant.id, seq, room, gateway: "gw", mid: `m${seq}`, state: "forwarded", reason: "", at: Date.now(), done: 0 });
    return { id: r.grant.id, get, busy };
  };
  return { ...t, ctx, post, grant };
}

test("跨群读: 任务在 B 时, 看得到 B 的人都看得到的 A 能读能搜, 只有接入人看得到的 P 拦下并写明原因", async () => {
  const t = setup();
  await t.post(A, "A 的需求讨论");
  const sb = await t.post(B, "B 的任务");
  await t.post(P, "P 的私密讨论");
  const g = await t.grant();
  t.ctx.store.bridge({ gid: g.id, seq: sb, room: B, gateway: "gw", mid: "m1", state: "forwarded", reason: "", at: Date.now(), done: 0 });
  assert.equal((await g.get(`/messages?room=${A}`)).status, 200, "A 的读者是 B 的超集");
  const p = await g.get(`/messages?room=${P}`);
  assert.deepEqual([p.status, p.body.error ?? p.body.message], [403, scopeLeak(`群${B}`, `群${P}`)]);
  const s = await g.get("/search?q=讨论");
  assert.deepEqual(s.body.messages.map((m: { room: string }) => m.room), [A], "搜不到 P");
  const r = await g.get("/rooms");
  assert.deepEqual(r.body.rooms.map((x: { room: string }) => x.room).sort(), [A, B]);
  assert.deepEqual(r.body.denied.map((x: { room: string }) => x.room), [P], "列表写明哪些不能读");
});

test("跨群读: --task 指定任务群; 没有任务群是接入人的私下任务, 范围内都能读; --task 不在范围内 400", async () => {
  const t = setup();
  await t.post(A, "A");
  await t.post(P, "P");
  const g = await t.grant();
  assert.equal((await g.get(`/messages?room=${P}`)).status, 200, "私下任务能读 P");
  assert.equal((await g.get(`/messages?room=${P}&task=${A}`)).status, 403, "为 A 的任务不能读 P");
  assert.equal((await g.get(`/messages?room=${A}&task=${P}`)).status, 200, "为 P 的任务能读更大的 A");
  assert.equal((await g.get(`/messages?room=${A}&task=9999`)).status, 400);
});

test("跨群读: 群主关掉 范围 Agent 读本群 后别的群的任务与私下任务读不到, 本群的任务照常", async () => {
  const t = setup();
  await t.post(A, "A");
  const g = await t.grant();
  t.chats.patchChat(A, { scopeRead: false });
  assert.equal(t.chats.chat(A)?.scopeRead, false, "关掉留 false");
  for (const q of [`task=${B}`, ""]) {
    const r = await g.get(`/messages?room=${A}${q ? `&${q}` : ""}`);
    assert.deepEqual([r.status, r.body.error ?? r.body.message], [403, ERR_SCOPE_READ_OFF], q || "私下");
  }
  assert.equal((await g.get(`/messages?room=${A}&task=${A}`)).status, 200);
});

test("跨群读进这一回合的执行记录, 被拦的也写; 单群令牌不受影响", async () => {
  const t = setup();
  await t.post(A, "A 的讨论");
  await t.post(P, "P");
  const sb = await t.post(B, "@Hark 看下");
  const g = await t.grant();
  t.ctx.store.bridge({ gid: g.id, seq: sb, room: B, gateway: "gw", mid: "m1", state: "forwarded", reason: "", at: Date.now() - 10, done: 0 });
  await g.get(`/messages?room=${A}`);
  await g.get(`/messages?room=${P}`);
  await g.get(`/messages?room=${B}`);
  const rec = (await call(t.core, CTX_GRANT_ROUTES, memberWho(ISSUER), "GET", `/api/v1/chats/${B}/turns/${sb}/record`)).body as TurnRecord;
  assert.deepEqual(
    rec.items.map((i) => i.text),
    [`读了群「群${A}」 (读消息)`, `想读群「群${P}」被拦: ${scopeLeak(`群${B}`, `群${P}`)}`],
    "本群的读不记",
  );
  const room = await t.grant({ kind: "room", channel: P });
  assert.equal((await room.get(`/messages?room=${P}`)).status, 200);
});
