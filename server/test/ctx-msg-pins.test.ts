import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxSourceId, type CtxScope, type Envelope, type Project } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { handleCtx } from "../src/ctx/route";
import { BASE, OWNER_UID, chatCore } from "./chat-core";

// 外接令牌版群内消息置顶 (#1033 片7): 身份按颁发人在群里的角色, 置顶还要 send; 列表同 ctx 读
const WS = "w:team";
const G1 = "1001";
const G3 = "1003";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const proj = (id: string, access: Project["access"]): Project => ({ id, workspace: WS, name: id, access, status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });

function setup() {
  const t = chatCore(["u_in", "u_adm"]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.joinWorkspace(WS, "u_in", "member");
  t.projects.ensureProject(proj("j:a", "workspace"));
  t.projects.ensureProject(proj("j:b", "invite"));
  t.projects.place(G1, "j:a", 0);
  t.projects.place(G3, "j:b", 0);
  t.rooms.add(G1, "u_in", "member");
  t.rooms.add(G1, "u_adm", "admin");
  const say = async (ch: string, text: string) =>
    (await t.core.pipeline.fromInput({ kind: "event", channel: ch, data: { title: text, severity: "normal" } } as never, { source: { id: "user:u_in", name: "u_in", type: "user" }, by: "u_in" }, ROUTE_ROOM)) as Envelope;
  const grant = (scope: CtxScope, perms: ("read" | "send")[] = ["read", "send"], uid = OWNER_UID) => ctx.store.issue(uid, { kind: "local", name: "Codex", scope, perms, ttlMs: 86_400_000 });
  const req = async (token: string, method: string, path: string) => {
    const url = new URL(`${BASE}/api/v1/ctx/msg-pins${path}`);
    const res = await handleCtx(t.core, new Request(url, { method, headers: { Authorization: `Bearer ${token}` } }), url);
    return { status: res.status, body: JSON.parse(await res.text()) as Record<string, any> };
  };
  return { ...t, say, grant, req };
}

test("ctx 置顶 / 列表 / 取消: 主人颁发的令牌是群主身份, 置顶人是 ctx:<令牌 id>; 重复置顶幂等", async () => {
  const t = setup();
  const m = await t.say(G1, "发版清单");
  const g = await t.grant({ kind: "room", channel: G1 });
  const put = await t.req(g.token, "PUT", `/${m.seq}`);
  assert.equal(put.status, 200, JSON.stringify(put.body));
  assert.deepEqual([put.body.room, put.body.seq, put.body.pinned, put.body.changed], [G1, m.seq, true, true]);
  assert.equal(put.body.pins[0].by.id, ctxSourceId(g.grant.id));
  assert.equal(put.body.pins[0].msg.text, "发版清单");
  assert.equal((await t.req(g.token, "PUT", `/${m.seq}`)).body.changed, false);
  const got = await t.req(g.token, "GET", `?room=${G1}`);
  assert.deepEqual(got.body.pins.map((p: any) => p.seq), [m.seq]);
  const del = await t.req(g.token, "DELETE", `/${m.seq}`);
  assert.deepEqual([del.status, del.body.pinned, del.body.changed, del.body.pins], [200, false, true, []]);
  assert.equal((await t.req(g.token, "DELETE", `/${m.seq}`)).body.changed, false);
});

test("ctx 越权: 只读令牌能列不能置顶 (缺 send), 成员颁发的令牌 403, 管理员颁发的可以; 范围外 403, 不存在 404", async () => {
  const t = setup();
  const m = await t.say(G1, "开工");
  const out = await t.say(G3, "别的群");
  const ro = await t.grant({ kind: "room", channel: G1 }, ["read"]);
  const denied = await t.req(ro.token, "PUT", `/${m.seq}`);
  assert.equal(denied.status, 403);
  assert.match(JSON.stringify(denied.body), /外接令牌缺少 send 权限/);
  assert.equal((await t.req(ro.token, "GET", `?room=${G1}`)).status, 200);
  const mem = await t.grant({ kind: "room", channel: G1 }, ["read", "send"], "u_in");
  const memPut = await t.req(mem.token, "PUT", `/${m.seq}`);
  assert.equal(memPut.status, 403);
  assert.match(JSON.stringify(memPut.body), /只有群主和管理员能置顶消息/);
  const adm = await t.grant({ kind: "room", channel: G1 }, ["read", "send"], "u_adm");
  assert.equal((await t.req(adm.token, "PUT", `/${m.seq}`)).status, 200);
  assert.equal((await t.req(mem.token, "DELETE", `/${m.seq}`)).status, 403);
  const g = await t.grant({ kind: "room", channel: G1 });
  assert.equal((await t.req(g.token, "PUT", `/${out.seq}`)).status, 403);
  assert.equal((await t.req(g.token, "GET", `?room=${G3}`)).status, 403);
  assert.equal((await t.req(g.token, "PUT", "/99999")).status, 404);
  assert.equal((await t.req("hxc_nope", "GET", `?room=${G1}`)).status, 401);
});
