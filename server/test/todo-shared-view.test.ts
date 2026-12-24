import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { TODO_SHARE_AREA, type PluginView, type ViewNode } from "@hx-aioa/protocol";
import { expectView } from "./expect-view";
import { memSql } from "./sql";

// #1362: 共享给我的待办原来是安卓按插件 id 手写的共享待办抽屉 (直调 pdata ?owner=), 现在待办插件出 hengxin666.todo.shared 挂 space.panel
const { PDataStore } = await import("../src/plugins/pdata");
const { TodoStore } = await import("../src/plugins/todos");
const { SHARED_CALL, actShared, renderShared } = await import("../src/plugins/todo-shared-view");

const ME = "u_me";
const ALICE = "u_alice";
const CH = "plugin-todo";
const NOW = Date.UTC(2026, 11, 25, 2, 0);
const FX_URL = new URL("../../protocol/fixtures/plugin-view/todo-shared.json", import.meta.url);
type Share = { owner: string; rid: string; role: "read" | "write" };

function setup(shares: Share[]) {
  const sql = memSql();
  const todos = new TodoStore(sql, new PDataStore(sql), () => ALICE, (fn) => fn());
  const svc = { todos, remind: { kick: () => undefined } } as never;
  const pushed: string[] = [];
  const core = {
    users: { ownerId: () => ALICE, get: (id: string) => (id === ALICE ? { name: "alice", display: "爱丽丝" } : null) },
    sockets: { toAllClients: () => undefined, clients: () => [] },
    shares: { list: () => shares.map((s) => ({ plugin: "hengxin666.todo", type: TODO_SHARE_AREA, rid: s.rid, owner: s.owner, member: ME, role: s.role, state: "active" })) },
    l2a: { publish: (_u: string, ev: string) => pushed.push(ev) },
  };
  const ctx = {
    core: () => core,
    shared: (uid: string, type: string) => (uid === ME && type === TODO_SHARE_AREA ? shares : []),
    access: (uid: string, type: string, rid: string, owner = uid) => (uid === owner ? "owner" : (shares.find((s) => s.owner === owner && s.rid === rid && type === TODO_SHARE_AREA && uid === ME)?.role ?? null)),
  } as never;
  let n = 0;
  const put = (id: string, title: string, area: string, state = "open") => assert.equal(typeof todos.upsert(CH, [{ id, title, area, state: state as never }], NOW + n++, ALICE), "object");
  return { svc, ctx, put, todos };
}

const groups = (v: PluginView) => v.nodes.filter((n): n is Extract<ViewNode, { t: "group" }> => n.t === "group");
const rowsOf = (g: Extract<ViewNode, { t: "group" }>) => (g.nodes[0] as Extract<ViewNode, { t: "list" }>).rows;

test("没人共享: 空态说清为什么空, 数据变了重取", () => {
  const { svc, ctx } = setup([]);
  const v = renderShared(svc, ME, ctx);
  expectView(v, { slot: "space.panel" });
  assert.equal(v.nodes[0]!.t, "empty");
  assert.deepEqual(v.refresh, { data: true });
});

test("按所有者与分区分组: 只列共享了的分区, 未完成在前; 可编辑的能勾, 只读的没有动作", () => {
  const { svc, ctx, put } = setup([{ owner: ALICE, rid: "家务", role: "write" }, { owner: ALICE, rid: "读书", role: "read" }]);
  put("a", "倒垃圾", "家务", "done");
  put("b", "洗碗", "家务");
  put("c", "读三体", "读书");
  put("d", "写周报", "工作");
  const v = renderShared(svc, ME, ctx);
  expectView(v, { slot: "space.panel" });
  const gs = groups(v);
  assert.deepEqual(gs.map((g) => [g.title, g.badge?.text, g.count]), [["爱丽丝 · 家务", "可编辑", "1 项未完成"], ["爱丽丝 · 读书", "只读", "1 项未完成"]]);
  assert.deepEqual(rowsOf(gs[0]!).map((r) => [r.title, r.value ?? "", r.actions?.[0]?.label]), [["洗碗", "", "完成"], ["倒垃圾", "已完成", "重新打开"]]);
  assert.equal(rowsOf(gs[1]!)[0]!.actions, undefined);
  assert.doesNotMatch(JSON.stringify(v), /写周报/, "没共享的分区不露");
});

test("分区共享了但还没有待办: 组里一句空态", () => {
  const { svc, ctx } = setup([{ owner: ALICE, rid: "空分区", role: "write" }]);
  const v = renderShared(svc, ME, ctx);
  expectView(v, { slot: "space.panel" });
  assert.equal((groups(v)[0]!.nodes[0] as Extract<ViewNode, { t: "list" }>).empty, "这个分区还没有待办");
});

test("勾完成写进所有者那份并重画, 再点重新打开; 只读与没共享的拒写", () => {
  const { svc, ctx, put, todos } = setup([{ owner: ALICE, rid: "家务", role: "write" }, { owner: ALICE, rid: "读书", role: "read" }]);
  put("b", "洗碗", "家务");
  put("c", "读三体", "读书");
  put("d", "写周报", "工作");
  const done = actShared(svc, ME, SHARED_CALL.toggle, { owner: ALICE, row: `${CH}:b` }, ctx);
  assert.equal(done.toast, "已完成\u2018洗碗\u2019");
  assert.equal(todos.get(CH, "b", ALICE)?.state, "done");
  expectView(done.view!, { slot: "space.panel" });
  assert.equal(actShared(svc, ME, SHARED_CALL.toggle, { owner: ALICE, row: `${CH}:b` }, ctx).toast, "已重新打开\u2018洗碗\u2019");
  assert.equal(todos.get(CH, "b", ALICE)?.state, "open");
  assert.throws(() => actShared(svc, ME, SHARED_CALL.toggle, { owner: ALICE, row: `${CH}:c` }, ctx), /只读/);
  assert.throws(() => actShared(svc, ME, SHARED_CALL.toggle, { owner: ALICE, row: `${CH}:d` }, ctx), /没有共享给你/);
  assert.equal(todos.get(CH, "d", ALICE)?.state, "open");
});

// 样例给 Web ?pvmock&todo 与安卓 PluginViewTodoTest 截图; TODO_FX=1 时重写, 平时核对样例仍是现在的画法
test("截图样例: 有共享 (可编辑 + 只读) 与没人共享, 与现在渲染一致", () => {
  const a = setup([{ owner: ALICE, rid: "家务", role: "write" }, { owner: ALICE, rid: "读书", role: "read" }]);
  a.put("a", "倒垃圾", "家务", "done");
  a.put("b", "洗碗", "家务");
  a.put("e", "给猫换水", "家务");
  a.put("c", "读三体", "读书");
  const fx = { list: renderShared(a.svc, ME, a.ctx), empty: renderShared(setup([]).svc, ME, setup([]).ctx) };
  if (process.env.TODO_FX) writeFileSync(FX_URL, `${JSON.stringify(fx, null, 1)}\n`);
  const saved = JSON.parse(readFileSync(FX_URL, "utf8")) as Record<string, PluginView>;
  for (const k of Object.keys(fx)) expectView(saved[k]!, { slot: "space.panel" });
  assert.deepEqual(saved, fx);
});
