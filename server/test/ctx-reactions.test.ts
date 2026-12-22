import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxSourceId, type CtxScope, type Envelope, type Project } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { handleCtx } from "../src/ctx/route";
import { BASE, OWNER_UID, chatCore } from "./chat-core";

// 外接令牌版表情反应 (#999 片3): 同 /events/seq/{seq}/reactions, 判权按令牌范围与 send 权限
const WS = "w:team";
const G1 = "1001";
const G3 = "1003";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const proj = (id: string, access: Project["access"]): Project => ({ id, workspace: WS, name: id, access, status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });

function setup() {
  const t = chatCore(["u_in"]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.joinWorkspace(WS, "u_in", "member");
  t.projects.ensureProject(proj("j:a", "workspace"));
  t.projects.ensureProject(proj("j:b", "invite"));
  t.projects.place(G1, "j:a", 0);
  t.projects.place(G3, "j:b", 0);
  const say = async (ch: string, text: string) =>
    (await t.core.pipeline.fromInput({ kind: "event", channel: ch, data: { title: text, severity: "normal" } } as never, { source: { id: "user:u_in", name: "u_in", type: "user" }, by: "u_in" }, ROUTE_ROOM)) as Envelope;
  const grant = (scope: CtxScope, perms: ("read" | "send")[] = ["read", "send"]) => ctx.store.issue(OWNER_UID, { kind: "local", name: "Codex", scope, perms, ttlMs: 86_400_000 });
  const req = async (token: string, method: string, seq: number, body?: unknown, q = "") => {
    const url = new URL(`${BASE}/api/v1/ctx/events/seq/${seq}/reactions${q}`);
    const res = await handleCtx(t.core, new Request(url, { method, headers: { Authorization: `Bearer ${token}` }, ...(body ? { body: JSON.stringify(body) } : {}) }), url);
    return { status: res.status, body: JSON.parse(await res.text()) as Record<string, any> };
  };
  return { ...t, say, grant, req };
}

test("ctx 贴 / 查 / 取消: 贴的人是 ctx:<令牌 id>, 回 {seq, reactions}", async () => {
  const t = setup();
  const m = await t.say(G1, "开工");
  const g = await t.grant({ kind: "room", channel: G1 });
  const me = ctxSourceId(g.grant.id);
  const put = await t.req(g.token, "PUT", m.seq, { emoji: "👍" });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  assert.equal(put.body.seq, m.seq);
  assert.deepEqual(put.body.reactions.map((r: any) => [r.emoji, r.users.map((u: any) => u.id)]), [["👍", [me]]]);
  assert.equal(put.body.reactions[0].users[0].name, "Codex");
  const got = await t.req(g.token, "GET", m.seq);
  assert.deepEqual(got.body, put.body);
  const del = await t.req(g.token, "DELETE", m.seq, undefined, `?emoji=${encodeURIComponent("👍")}`);
  assert.deepEqual(del.body, { seq: m.seq, reactions: [] });
  assert.equal("reactions" in t.store.bySeq(m.seq)!, false);
});

test("ctx 判权: 没 send 403, 范围外的群 403, 不存在 404, 坏表情 400", async () => {
  const t = setup();
  const m = await t.say(G1, "开工");
  const out = await t.say(G3, "别的群");
  const ro = await t.grant({ kind: "room", channel: G1 }, ["read"]);
  const denied = await t.req(ro.token, "PUT", m.seq, { emoji: "👍" });
  assert.equal(denied.status, 403);
  assert.match(JSON.stringify(denied.body), /外接令牌缺少 send 权限/);
  assert.match(JSON.stringify((await t.req(ro.token, "DELETE", m.seq, undefined, `?emoji=${encodeURIComponent("👍")}`)).body), /外接令牌缺少 send 权限/);
  const g = await t.grant({ kind: "room", channel: G1 });
  assert.equal((await t.req(g.token, "PUT", out.seq, { emoji: "👍" })).status, 403);
  assert.equal((await t.req(g.token, "GET", out.seq)).status, 404);
  assert.equal((await t.req(g.token, "PUT", 99_999, { emoji: "👍" })).status, 404);
  assert.equal((await t.req(g.token, "PUT", m.seq, { emoji: "ok" })).status, 400);
  assert.equal((await t.req("hxc_nope", "GET", m.seq)).status, 401);
});
