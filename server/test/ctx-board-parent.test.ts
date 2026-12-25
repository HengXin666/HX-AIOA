import assert from "node:assert/strict";
import { test } from "node:test";
import { BOARD_GROUP, TODO_PLUGIN, boardTodoId, todoFlow, type CtxPerm } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { handleCtx } from "../src/ctx/route";
import { PDataStore } from "../src/plugins/pdata";
import { TodoStore } from "../src/plugins/todos";
import { BASE, OWNER_UID, chatCore } from "./chat-core";
import { wrows } from "./wrows";

// 看板父项: 外接令牌把活挂到自己那组的父项下, 默认只列顶层, all=1 全列; 每次 set 只写 1 行 (CF 口径 pdata 行 + rev 索引)
const PER_ITEM = 2;
const PLAN = "cf-optimization-plan";
const KIDS = Array.from({ length: 15 }, (_, i) => `cf-plan-${i + 1}`);

function setup() {
  const t = chatCore();
  const w = wrows(t.sql);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const todos = new TodoStore(t.sql, new PDataStore(w.sql), () => OWNER_UID, (fn) => fn());
  Object.assign(t.core, {
    ctx,
    config: { settings: async () => ({}) },
    kernel: { isEnabled: (uid: string, id: string) => uid === OWNER_UID && id === TODO_PLUGIN },
    l2a: { aspects: () => [], get: () => ({ todos }), publish: () => undefined },
  });
  const grant = (name: string, perms: CtxPerm[] = ["read", "send"]) => ctx.store.issue(OWNER_UID, { kind: "local", name, scope: { kind: "room", channel: "1001" }, perms, ttlMs: 86_400_000 });
  const req = async (token: string, method: string, body?: unknown, q = "") => {
    const url = new URL(`${BASE}/api/v1/ctx/board${q}`);
    const res = await handleCtx(t.core, new Request(url, { method, headers: { Authorization: `Bearer ${token}` }, ...(body ? { body: JSON.stringify(body) } : {}) }), url);
    return { status: res.status, body: JSON.parse(await res.text()) as Record<string, any> };
  };
  const set = (token: string, ...items: unknown[]) => req(token, "POST", { items });
  const row = (gid: string, id: string) => todos.get(BOARD_GROUP, boardTodoId(gid, id));
  return { todos, w, grant, req, set, row };
}

test("新活带 parent 挂上; 只给 {id, parent} 不动标题状态前置说明; 改挂, null 清回顶层", async () => {
  const t = setup();
  const a = await t.grant("衡直");
  const gid = a.grant.id;
  assert.equal((await t.set(a.token, { id: "p1", title: "父一" }, { id: "p2", title: "父二" })).status, 200);
  const r = await t.set(a.token, { id: "k", title: "子", state: "doing", note: "说明", after: ["p2"], parent: "p1" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.items[0].parent, "p1");
  assert.deepEqual(r.body.items[0].after, ["p2"]);
  assert.equal(t.row(gid, "k")?.parent, boardTodoId(gid, "p1"));
  t.w.n.w = 0;
  const re = await t.set(a.token, { id: "k", parent: "p2" });
  assert.equal(re.status, 200, JSON.stringify(re.body));
  assert.equal(t.w.n.w, PER_ITEM, "改挂只写 1 行");
  const k = t.row(gid, "k")!;
  assert.deepEqual([k.title, k.state, k.note, k.after, k.parent], ["子", "doing", "说明", [boardTodoId(gid, "p2")], boardTodoId(gid, "p2")]);
  const clr = await t.set(a.token, { id: "k", parent: null });
  assert.equal(clr.status, 200);
  assert.equal(t.row(gid, "k")?.parent, undefined);
  assert.equal(t.row(gid, "k")?.title, "子");
});

test("父项判权: 别组的, 不存在的, 自己, 成环都拒, 说中文原因", async () => {
  const t = setup();
  const a = await t.grant("衡直");
  const b = await t.grant("衡池");
  await t.set(b.token, { id: "bp", title: "别组的父项" });
  await t.set(a.token, { id: "x", title: "X" }, { id: "y", title: "Y", parent: "x" }, { id: "z", title: "Z", parent: "y" });
  const other = await t.set(a.token, { id: "x", parent: "bp" });
  assert.equal(other.status, 400);
  assert.match(other.body.error ?? JSON.stringify(other.body), /父项 bp 不在你这组的看板上/);
  const ghost = await t.set(a.token, { id: "x", parent: "nope" });
  assert.match(JSON.stringify(ghost.body), /父项 nope 不在你这组的看板上/);
  const self = await t.set(a.token, { id: "x", parent: "x" });
  assert.equal(self.status, 400);
  assert.match(JSON.stringify(self.body), /不能挂到自己下面/);
  const loop = await t.set(a.token, { id: "x", parent: "z" });
  assert.equal(loop.status, 400);
  assert.match(JSON.stringify(loop.body), /父项成环: x -> z -> y -> x/);
  const batch = await t.set(a.token, { id: "m", title: "M", parent: "n" }, { id: "n", title: "N", parent: "m" });
  assert.match(JSON.stringify(batch.body), /父项成环/);
  assert.equal(t.row(a.grant.id, "x")?.parent, undefined, "拒了不写");
  assert.equal(t.row(a.grant.id, "m"), null);
});

test("一件父项 15 个子项: 默认只列父项, all=1 全列带 parent 与 after (活 id); 旧数据的前置顺手换成全行 id, 每次 set 写 1 行", async () => {
  const t = setup();
  const a = await t.grant("衡直");
  const gid = a.grant.id;
  // 旧数据: after 存的是活 id
  const legacy = KIDS.map((id, i) => ({ id: boardTodoId(gid, id), title: `节点 ${i + 1}`, lead: "衡直", leadId: gid, ...(i ? { after: [KIDS[i - 1]!] } : {}) }));
  assert.equal(typeof t.todos.upsert(BOARD_GROUP, [{ id: boardTodoId(gid, PLAN), title: "CF 额度优化", lead: "衡直", leadId: gid }, ...legacy]), "object");
  const before = await t.req(a.token, "GET", undefined, "?all=1");
  assert.deepEqual(before.body.items.find((x: any) => x.id === "cf-plan-2").after, ["cf-plan-1"]);
  for (const id of KIDS) {
    t.w.n.w = 0;
    const r = await t.set(a.token, { id, parent: PLAN });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(t.w.n.w, PER_ITEM, `${id} 只写 1 行`);
  }
  const top = await t.req(a.token, "GET");
  assert.deepEqual(top.body.items.map((x: any) => x.id), [PLAN]);
  const mine = await t.req(a.token, "GET", undefined, "?mine=1");
  assert.deepEqual(mine.body.items.map((x: any) => x.id), [PLAN]);
  const all = await t.req(a.token, "GET", undefined, "?mine=1&all=1");
  assert.equal(all.body.items.length, 16);
  for (const [i, id] of KIDS.entries()) {
    const x = all.body.items.find((y: any) => y.id === id);
    assert.equal(x.parent, PLAN);
    assert.deepEqual(x.after, i ? [KIDS[i - 1]] : undefined);
    assert.equal(x.title, `节点 ${i + 1}`);
  }
  // 存的是全行 id, Web 树形 (群:parent) 与关系图 (群:after) 按行 id 连得上
  const rows = t.todos.list(BOARD_GROUP);
  const ids = new Set(rows.map((r) => r.id));
  for (const [i, id] of KIDS.entries()) {
    const r = t.row(gid, id)!;
    assert.equal(r.parent, boardTodoId(gid, PLAN));
    if (i) assert.deepEqual(r.after, [boardTodoId(gid, KIDS[i - 1]!)]);
    for (const x of [r.parent!, ...(r.after ?? [])]) assert.ok(ids.has(x), x);
  }
  // 关系图用的依赖流: 14 条前后连线都在
  const flow = todoFlow(rows);
  const edges = KIDS.slice(1).filter((id, i) => flow.get(boardTodoId(gid, id))?.waiting.includes(boardTodoId(gid, KIDS[i]!)));
  assert.equal(edges.length, KIDS.length - 1);
});

test("前置写活 id 落库成全行 id, 没建的也加前缀, 同批的父项认得", async () => {
  const t = setup();
  const a = await t.grant("衡直");
  const gid = a.grant.id;
  const r = await t.set(a.token, { id: "p", title: "父" }, { id: "c", title: "子", parent: "p", after: ["later"] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(t.row(gid, "c")?.after, [boardTodoId(gid, "later")]);
  assert.deepEqual(r.body.items.find((x: any) => x.id === "c").after, ["later"]);
});
