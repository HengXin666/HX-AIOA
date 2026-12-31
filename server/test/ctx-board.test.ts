import assert from "node:assert/strict";
import { test } from "node:test";
import { AOP_POINTS, BOARD_GROUP, TODO_PLUGIN, type CtxPerm } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { handleCtx } from "../src/ctx/route";
import { PDataStore } from "../src/plugins/pdata";
import { TodoStore } from "../src/plugins/todos";
import { BASE, OWNER_UID, chatCore } from "./chat-core";

// 任务看板 (#1062): 外接令牌读整块板 (read), 只写自己那组 (send), 不能删; 写完推 pdata_sync
const G1 = "1001";

function setup(enabled = true) {
  const t = chatCore();
  const ctx = new CtxService(t.sql, null, () => t.core);
  const todos = new TodoStore(t.sql, new PDataStore(t.sql), () => OWNER_UID, (fn) => fn());
  const pushed: unknown[] = [];
  Object.assign(t.core, {
    ctx,
    config: { settings: async () => ({}) },
    kernel: { isEnabled: (uid: string, id: string) => enabled && uid === OWNER_UID && id === TODO_PLUGIN },
    l2a: { aspects: () => [], get: () => ({ todos }), publish: (...a: unknown[]) => void pushed.push(a) },
  });
  const grant = (name: string, perms: CtxPerm[] = ["read", "send"]) => ctx.store.issue(OWNER_UID, { kind: "local", name, scope: { kind: "room", channel: G1 }, perms, ttlMs: 86_400_000 });
  const req = async (token: string, method: string, body?: unknown, q = "") => {
    const url = new URL(`${BASE}/api/v1/ctx/board${q}`);
    const res = await handleCtx(t.core, new Request(url, { method, headers: { Authorization: `Bearer ${token}` }, ...(body ? { body: JSON.stringify(body) } : {}) }), url);
    return { status: res.status, body: JSON.parse(await res.text()) as Record<string, any> };
  };
  return { ...t, todos, grant, req, pushed };
}

test("看板: 写自己那组盖上派活方, 读到全部组, mine 只看自己的", async () => {
  const t = setup();
  const a = await t.grant("小澪");
  const b = await t.grant("小凛");
  const w = await t.req(a.token, "POST", { items: [{ id: "i1062", title: "待办看板", state: "doing", who: "子 Agent", link: "https://github.com/HengXin666/HX-AIOA/issues/1062" }] });
  assert.equal(w.status, 200, JSON.stringify(w.body));
  assert.deepEqual(w.body.items[0], { id: "i1062", title: "待办看板", state: "doing", lead: "小澪", leadId: a.grant.id, mine: true, updated: w.body.items[0].updated, who: "子 Agent", link: "https://github.com/HengXin666/HX-AIOA/issues/1062" });
  await t.req(b.token, "POST", { items: [{ id: "i1", title: "别的活", state: "needs_verify" }] });
  const all = await t.req(a.token, "GET");
  assert.deepEqual(all.body.items.map((x: any) => [x.lead, x.id, x.mine]).sort(), [["小凛", "i1", false], ["小澪", "i1062", true]]);
  const mine = await t.req(b.token, "GET", undefined, "?mine=1");
  assert.deepEqual(mine.body.items.map((x: any) => x.id), ["i1"]);
  assert.equal(mine.body.items[0].state, "needs_verify", "Agent 停下写待验收 (#2422)");
  const rows = t.todos.list(BOARD_GROUP);
  assert.deepEqual(rows.map((r) => r.id).sort(), [`b.${a.grant.id}.i1062`, `b.${b.grant.id}.i1`].sort());
  assert.equal(t.pushed.length, 2);
});

test("看板: 同 id 更新只改自己那条, 伪造派活方的字段被拒", async () => {
  const t = setup();
  const a = await t.grant("小澪");
  const b = await t.grant("小凛");
  await t.req(a.token, "POST", { items: [{ id: "x", title: "A 的活" }] });
  await t.req(b.token, "POST", { items: [{ id: "x", title: "B 的活" }] });
  const up = await t.req(a.token, "POST", { items: [{ id: "x", state: "needs_verify" }] });
  assert.equal(up.body.items[0].title, "A 的活");
  assert.equal(t.todos.list(BOARD_GROUP).find((r) => r.leadId === b.grant.id)?.state, "open");
  const fake = await t.req(a.token, "POST", { items: [{ id: "y", title: "冒名", lead: "小凛", leadId: b.grant.id }] });
  assert.equal(fake.status, 400);
  const drop = await t.req(a.token, "POST", { items: [{ id: "x", state: "dropped" }] });
  assert.equal(drop.status, 400);
});

test("看板判权: 只读令牌能读不能写, 插件没启用 404, 没有删除", async () => {
  const t = setup();
  const ro = await t.grant("只读", ["read"]);
  assert.equal((await t.req(ro.token, "GET")).status, 200);
  assert.equal((await t.req(ro.token, "POST", { items: [{ id: "a", title: "x" }] })).status, 403);
  assert.equal((await t.req(ro.token, "DELETE")).status, 404);
  const off = setup(false);
  const g = await off.grant("小澪");
  assert.equal((await off.req(g.token, "GET")).status, 404);
});

test("切点登记: todo.board.read / todo.board.write 在 AOP_POINTS, 服务端运行", () => {
  assert.equal(AOP_POINTS["todo.board.read"].run, "server");
  assert.equal(AOP_POINTS["todo.board.write"].issue, "#1062");
});

// #1100 打通: 同群同 repo#issue 只留一条
const ISSUE = { repo: "HengXin666/HX-AIOA", issue: 1100 };

test("看板并到整理员那条: 不新建 b 行, 写 state/who/link/派活方并记 bid, 之后按活 id 写回同一条", async () => {
  const t = setup();
  t.todos.upsert(BOARD_GROUP, [{ id: "t-9", title: "整理员的点子", note: "原话", ...ISSUE }]);
  const a = await t.grant("小澪");
  const w = await t.req(a.token, "POST", { items: [{ id: "w1", title: "看板标题", state: "doing", who: "子 Agent", ...ISSUE }] });
  assert.equal(w.status, 200, JSON.stringify(w.body));
  assert.equal(w.body.items[0].id, "w1");
  assert.equal(w.body.items[0].title, "整理员的点子");
  const rows = t.todos.list(BOARD_GROUP);
  assert.deepEqual(rows.map((r) => r.id), ["t-9"]);
  assert.deepEqual([rows[0].state, rows[0].who, rows[0].lead, rows[0].bid, rows[0].note], ["doing", "子 Agent", "小澪", "w1", "原话"]);
  await t.req(a.token, "POST", { items: [{ id: "w1", state: "needs_verify" }] });
  assert.equal(t.todos.get(BOARD_GROUP, "t-9")?.state, "needs_verify");
  const read = await t.req(a.token, "GET", undefined, "?mine=1");
  assert.deepEqual(read.body.items.map((x: any) => x.id), ["w1"]);
  const b = await t.grant("小凛");
  const other = await t.req(b.token, "POST", { items: [{ id: "w2", title: "抢活", ...ISSUE }] });
  assert.equal(other.status, 409);
});

test("同群已有同 repo#issue 时新建被拒并给出已有 id; 改别的字段照常", () => {
  const t = setup();
  t.todos.upsert(BOARD_GROUP, [{ id: "b.x.w1", title: "看板的活", lead: "小澪", leadId: "x", ...ISSUE }]);
  assert.match(String(t.todos.upsert(BOARD_GROUP, [{ id: "t-1", title: "又建一条", ...ISSUE }])), /已有 HengXin666\/HX-AIOA#1100 的待办 b\.x\.w1/);
  assert.equal(typeof t.todos.upsert(BOARD_GROUP, [{ id: "b.x.w1", state: "doing" }]), "object");
});

test("前置成环被拒, 不存在的前置放行", () => {
  const t = setup();
  t.todos.upsert(BOARD_GROUP, [{ id: "a", title: "A" }, { id: "b", title: "B", after: ["a"] }]);
  assert.equal(t.todos.upsert(BOARD_GROUP, [{ id: "a", after: ["b"] }]), "前置成环: a -> b -> a");
  assert.equal(typeof t.todos.upsert(BOARD_GROUP, [{ id: "a", after: ["ghost"] }]), "object");
});
