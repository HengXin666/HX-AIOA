import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxSourceId, type CtxScope, type Envelope, type Project } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { handleCtx } from "../src/ctx/route";
import { BASE, OWNER_UID, chatCore } from "./chat-core";

// 投票 (#1033 片8): 外接令牌发起 / 投票 / 看结果; 判权按令牌范围与 send 权限, 过切点 message.poll.create / message.poll.cast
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
  const grant = (scope: CtxScope, perms: ("read" | "send")[] = ["read", "send"], name = "Codex") => ctx.store.issue(OWNER_UID, { kind: "local", name, scope, perms, ttlMs: 86_400_000 });
  const call = async (token: string, method: string, path: string, body?: unknown) => {
    const url = new URL(`${BASE}/api/v1/ctx${path}`);
    const res = await handleCtx(t.core, new Request(url, { method, headers: { Authorization: `Bearer ${token}` }, ...(body ? { body: JSON.stringify(body) } : {}) }), url);
    return { status: res.status, body: JSON.parse(await res.text()) as Record<string, any> };
  };
  const vote = (token: string, seq: number, choices: number[]) => call(token, "PUT", `/events/seq/${seq}/poll`, { choices });
  const tally = (p: any) => p.options.map((o: any) => o.users.map((u: any) => u.id));
  return { ...t, say, grant, call, vote, tally };
}

test("发起: 群里多一条带 data.poll 的消息, 正文列出选项; 投票原地改这条, 看结果一致", async () => {
  const t = setup();
  const a = await t.grant({ kind: "room", channel: G1 });
  const b = await t.grant({ kind: "room", channel: G1 }, ["read", "send"], "Claude");
  const made = await t.call(a.token, "POST", "/polls", { room: G1, question: "午饭吃什么", options: ["面", " 饭 "] });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const seq = made.body.seq as number;
  const ev = t.store.bySeq(seq)! as Extract<Envelope, { kind: "event" }>;
  assert.equal(ev.data.summary, "📊 投票: 午饭吃什么\n1. 面\n2. 饭");
  assert.deepEqual(ev.data.poll?.options.map((o) => o.text), ["面", "饭"]);
  assert.equal(ev.data.poll?.by, ctxSourceId(a.grant.id));
  const v1 = await t.vote(a.token, seq, [1]);
  assert.equal(v1.status, 200, JSON.stringify(v1.body));
  await t.vote(b.token, seq, [1]);
  const meA = ctxSourceId(a.grant.id);
  const meB = ctxSourceId(b.grant.id);
  assert.deepEqual(t.tally((await t.vote(a.token, seq, [0])).body.poll), [[meA], [meB]]);
  const shown = await t.call(b.token, "GET", `/events/seq/${seq}/poll`);
  assert.deepEqual(t.tally(shown.body.poll), [[meA], [meB]]);
  assert.equal(shown.body.poll.options[0].users[0].name, "Codex");
  assert.equal(t.store.bySeq(seq)!.seq, seq);
  assert.deepEqual(t.tally((await t.vote(a.token, seq, [])).body.poll), [[], [meB]]);
});

test("多选可投多个, 单选投多个 400; 越界与坏请求 400; 重复投同样的不变", async () => {
  const t = setup();
  const g = await t.grant({ kind: "room", channel: G1 });
  const single = (await t.call(g.token, "POST", "/polls", { room: G1, question: "单选", options: ["a", "b"] })).body.seq;
  const multi = await t.call(g.token, "POST", "/polls", { room: G1, question: "多选", options: ["a", "b", "c"], multi: true });
  assert.match((t.store.bySeq(multi.body.seq) as any).data.title, /^📊 投票 \(多选\): 多选/);
  assert.equal((await t.vote(g.token, single, [0, 1])).status, 400);
  assert.equal((await t.vote(g.token, single, [2])).status, 400);
  const me = ctxSourceId(g.grant.id);
  assert.deepEqual(t.tally((await t.vote(g.token, multi.body.seq, [2, 0, 2])).body.poll), [[me], [], [me]]);
  assert.deepEqual(t.tally((await t.vote(g.token, multi.body.seq, [0, 2])).body.poll), [[me], [], [me]]);
  for (const body of [{ room: G1, question: "", options: ["a", "b"] }, { room: G1, question: "q", options: ["a"] }, { room: G1, question: "q", options: ["a", "a"] }, { room: G1, question: "q", options: ["a", ""] }])
    assert.equal((await t.call(g.token, "POST", "/polls", body)).status, 400, JSON.stringify(body));
  const plain = await t.say(G1, "不是投票");
  assert.equal((await t.vote(g.token, plain.seq, [0])).status, 400);
  assert.equal((await t.call(g.token, "GET", `/events/seq/${plain.seq}/poll`)).status, 400);
});

test("越权被拒: 没 send 不能发起和投 (能看), 范围外的群 403 / 404, 不存在 404, 坏令牌 401", async () => {
  const t = setup();
  const g = await t.grant({ kind: "room", channel: G1 });
  const seq = (await t.call(g.token, "POST", "/polls", { room: G1, question: "q", options: ["a", "b"] })).body.seq;
  const ro = await t.grant({ kind: "room", channel: G1 }, ["read"]);
  const denied = await t.call(ro.token, "POST", "/polls", { room: G1, question: "q", options: ["a", "b"] });
  assert.equal(denied.status, 403);
  assert.match(JSON.stringify(denied.body), /外接令牌缺少 send 权限/);
  assert.equal((await t.vote(ro.token, seq, [0])).status, 403);
  assert.equal((await t.call(ro.token, "GET", `/events/seq/${seq}/poll`)).status, 200);
  const other = await t.grant({ kind: "room", channel: G3 });
  assert.equal((await t.call(other.token, "POST", "/polls", { room: G1, question: "q", options: ["a", "b"] })).status, 403);
  assert.equal((await t.vote(other.token, seq, [0])).status, 403);
  assert.equal((await t.call(other.token, "GET", `/events/seq/${seq}/poll`)).status, 404);
  assert.equal((await t.vote(g.token, 99_999, [0])).status, 404);
  assert.equal((await t.call("hxc_nope", "GET", `/events/seq/${seq}/poll`)).status, 401);
  assert.deepEqual(t.tally((t.store.bySeq(seq) as any).data.poll), [[], []]);
});
