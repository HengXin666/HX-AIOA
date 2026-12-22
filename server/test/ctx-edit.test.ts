import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxSourceId, type CtxScope, type Envelope, type Project } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { handleCtx } from "../src/ctx/route";
import { BASE, OWNER_UID, chatCore } from "./chat-core";

// 外接令牌版消息编辑 (#1033 片6): 只能改它自己 (ctx:<令牌 id>) 发的, 要 send 权限且群在范围里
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
  const say = async (ch: string, text: string, source = { id: "user:u_in", name: "u_in", type: "user" }) =>
    (await t.core.pipeline.fromInput({ kind: "event", channel: ch, data: { title: text, severity: "normal" } } as never, { source, by: "u_in" } as never, ROUTE_ROOM)) as Envelope;
  const grant = (scope: CtxScope, perms: ("read" | "send")[] = ["read", "send"]) => ctx.store.issue(OWNER_UID, { kind: "local", name: "Codex", scope, perms, ttlMs: 86_400_000 });
  const req = async (token: string, seq: number, body?: unknown) => {
    const url = new URL(`${BASE}/api/v1/ctx/events/seq/${seq}/edit`);
    const res = await handleCtx(t.core, new Request(url, { method: "PUT", headers: { Authorization: `Bearer ${token}` }, ...(body ? { body: JSON.stringify(body) } : {}) }), url);
    return { status: res.status, body: JSON.parse(await res.text()) as Record<string, any> };
  };
  return { ...t, say, grant, req };
}

test("ctx 改自己发的: 回改好的整条, seq 不变, 带 edited", async () => {
  const t = setup();
  const g = await t.grant({ kind: "room", channel: G1 });
  const mine = await t.say(G1, "收到, 开工", { id: ctxSourceId(g.grant.id), name: "Codex", type: "agent" });
  const r = await t.req(g.token, mine.seq, { text: "收到, 已开 PR" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.seq, mine.seq);
  assert.equal(r.body.data.title, "收到, 已开 PR");
  assert.equal(r.body.edited.count, 1);
  assert.deepEqual(r.body.edited.history.map((h: any) => h.text), ["收到, 开工"]);
});

test("ctx 越权: 改人发的 403, 没 send 403, 范围外的群 403, 不存在 404", async () => {
  const t = setup();
  const g = await t.grant({ kind: "room", channel: G1 });
  const human = await t.say(G1, "人说的");
  const r = await t.req(g.token, human.seq, { text: "篡改" });
  assert.equal(r.status, 403);
  assert.match(JSON.stringify(r.body), /只能编辑自己发的消息/);
  const ev = t.store.bySeq(human.seq)!;
  assert.equal(ev.kind === "event" && ev.data.title, "人说的");
  const ro = await t.grant({ kind: "room", channel: G1 }, ["read"]);
  assert.equal((await t.req(ro.token, human.seq, { text: "x" })).status, 403);
  const out = await t.say(G3, "别的群");
  assert.equal((await t.req(g.token, out.seq, { text: "x" })).status, 403);
  assert.equal((await t.req(g.token, 99_999, { text: "x" })).status, 404);
});
