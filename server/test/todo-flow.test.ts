import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginView, ViewFlowNode, ViewNode } from "@hx-aioa/protocol";
import { expectView } from "./expect-view";
import { memSql } from "./sql";

const { PDataStore } = await import("../src/plugins/pdata");
const { TodoStore } = await import("../src/plugins/todos");
const { actFlow, renderFlow, chainOrder } = await import("../src/plugins/todo-flow");

// #1104 依赖流界面: 接下来只列能做的, 完成前置后续当场出现; 关系图连线加依赖, 删线, 连环被拒
const CH = "plugin-todo";
const OWNER = "u_owner";
const NOW = Date.UTC(2026, 11, 24, 2, 0);

function setup() {
  const sql = memSql();
  const todos = new TodoStore(sql, new PDataStore(sql), () => OWNER, (fn) => fn());
  const svc = { todos, remind: { kick: () => undefined } } as never;
  const ctx = { core: () => ({ sockets: { toAllClients: () => undefined, clients: () => [] }, shares: { list: () => [] }, l2a: { publish: () => undefined }, users: { ownerId: () => OWNER }, toAccount: () => undefined }) } as never;
  let n = 0;
  const put = (id: string, title: string, after?: string[], area = "测试") => assert.equal(typeof todos.upsert(CH, [{ id, title, area, ...(after ? { after } : {}) }], NOW + n++, OWNER), "object");
  return { svc, ctx, put };
}

const tabs = (v: PluginView) => v.nodes.find((n): n is Extract<ViewNode, { t: "tabs" }> => n.t === "tabs")!.items;
const flows = (nodes: ViewNode[]): ViewFlowNode[] => nodes.flatMap((n) => (n.t === "flow" ? [n] : n.t === "section" ? flows(n.nodes) : []));
const nextTitles = (v: PluginView) => flows(tabs(v)[0]!.nodes).flatMap((f) => f.items.map((i) => i.title));
const key = (id: string) => `${CH}:${id}`;

test("三项 A→B→C: 接下来只有 A; 完成 A 出现 B, 完成 B 出现 C", () => {
  const { svc, ctx, put } = setup();
  put("a", "A");
  put("b", "B", ["a"]);
  put("c", "C", ["b"]);
  const v0 = renderFlow(svc, OWNER, NOW);
  expectView(v0);
  assert.deepEqual(nextTitles(v0), ["A"]);
  const r1 = actFlow(svc, OWNER, "done", { id: key("a") }, ctx);
  assert.equal(r1.toast, "已完成\u2018A\u2019, 解锁\u2018B\u2019");
  assert.deepEqual(nextTitles(r1.view!), ["B"]);
  const r2 = actFlow(svc, OWNER, "done", { id: key("b") }, ctx);
  assert.deepEqual(nextTitles(r2.view!), ["C"]);
});

test("分区页: 列表按链排, 关系图可连线, 状态与解锁数对", () => {
  const { svc, put } = setup();
  put("design", "出设计稿");
  put("front", "写前端页面", ["design"]);
  put("api", "写接口");
  put("join", "联调", ["front", "api"]);
  const area = flows(tabs(renderFlow(svc, OWNER, NOW))[1]!.nodes)[0]!;
  assert.equal(area.graph, true);
  assert.ok(area.link && area.unlink);
  assert.deepEqual(area.items.map((i) => [i.title, i.state, i.unlocks ?? 0]), [["出设计稿", "next", 1], ["写前端页面", "wait", 0], ["写接口", "next", 0], ["联调", "wait", 0]]);
  assert.equal(area.items[3]!.meta, "等 2 项");
  assert.equal(area.items[1]!.meta, "等\u2018出设计稿\u2019");
});

test("连线加依赖, 删线, 连环被拒并列出环", () => {
  const { svc, ctx, put } = setup();
  put("a", "A");
  put("b", "B", ["a"]);
  put("c", "C");
  const r = actFlow(svc, OWNER, "link", { from: key("b"), to: key("c") }, ctx);
  assert.deepEqual(nextTitles(r.view!), ["A"]);
  assert.throws(() => actFlow(svc, OWNER, "link", { from: key("c"), to: key("a") }, ctx), /会连成环: A → B → C → A/);
  const u = actFlow(svc, OWNER, "unlink", { from: key("b"), to: key("c") }, ctx);
  assert.deepEqual(nextTitles(u.view!).sort(), ["A", "C"]);
});

test("快速添加进接下来; 旧数据没有 after 照常列出", () => {
  const { svc, ctx } = setup();
  const r = actFlow(svc, OWNER, "add", { title: "  买菜 " }, ctx);
  assert.deepEqual(nextTitles(r.view!), ["买菜"]);
  assert.throws(() => actFlow(svc, OWNER, "add", { title: " " }, ctx), /先写上/);
  assert.equal(typeof chainOrder, "function");
});

test("#1160 手机页对齐 NextTodo: 优先级圈色, 每页底部一个快速添加栏, 行可点开", () => {
  const { svc, ctx, put } = setup();
  put("a", "急事");
  put("b", "普通");
  put("c", "以后");
  svc.todos.upsert(CH, [{ id: "a", prio: 1 }, { id: "c", prio: 3 }], NOW + 9, OWNER);
  const v = renderFlow(svc, OWNER, NOW);
  expectView(v);
  for (const t of tabs(v)) {
    const forms = t.nodes.filter((n) => n.t === "form");
    assert.equal(forms.length, 1, `${t.title} 只有一个添加栏`);
    assert.equal(t.nodes.at(-1)!.t === "form" && t.nodes.at(-1)!.quick, true, `${t.title} 的添加栏在页底, 是快速添加`);
  }
  const rings = Object.fromEntries(flows(tabs(v)[0]!.nodes).flatMap((f) => f.items.map((i) => [i.title, i.ring])));
  assert.deepEqual(rings, { 急事: "danger", 普通: "warning", 以后: undefined });
  assert.ok(flows(tabs(v)[0]!.nodes).every((f) => f.open?.call === "open"));
  assert.ok(actFlow(svc, OWNER, "open", { id: key("a") }, ctx).go?.endsWith(`/todo/${encodeURIComponent(CH)}/a`), "点行回待办详情的站内地址 (#1311)");
});
