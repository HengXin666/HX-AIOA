import assert from "node:assert/strict";
import { test } from "node:test";
import { type PluginView, type ViewKanbanNode, type ViewNode } from "@hx-aioa/protocol";
import { expectView } from "./expect-view";
import { memSql } from "./sql";

// 看板加待验收分组 (#2422): 接下来视图里待验收折在已完成前, 不进接下来; 看板按状态分列多一列待验收 (没有行时不出)
const { PDataStore } = await import("../src/plugins/pdata");
const { TodoStore } = await import("../src/plugins/todos");
const { actBoard, renderBoard } = await import("../src/plugins/todo-board-view");

const ME = "u_me";
const CH = "plugin-todo";
const NOW = Date.UTC(2026, 11, 30, 2, 0);

function setup() {
  const sql = memSql();
  const todos = new TodoStore(sql, new PDataStore(sql), () => ME, (fn) => fn());
  const svc = { todos, remind: { kick: () => undefined } } as never;
  const kv = new Map<string, unknown>();
  const core = { users: { ownerId: () => ME, get: () => null }, sockets: { toAllClients: () => undefined, clients: () => [] }, shares: { list: () => [] }, l2a: { publish: () => undefined }, toAccount: () => undefined };
  const ctx = { core: () => core, storage: { get: async (k: string) => kv.get(k), put: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)) }, shared: () => [], access: () => "owner" } as never;
  todos.upsert(CH, [
    { id: "a", title: "修登录", state: "needs_verify", repo: "o/r", link: "https://github.com/o/r/pull/3", lead: "PM", leadId: "ctx_a", who: "Hark" },
    { id: "b", title: "写文档", state: "doing", lead: "PM", leadId: "ctx_a" },
    { id: "c", title: "上线", state: "done", lead: "PM", leadId: "ctx_a" },
  ], NOW - 3_600_000, ME);
  return { svc, ctx };
}
const page = { slot: "app.page" as const, ctx: {} };
const sections = (nodes: ViewNode[]): string[] => nodes.flatMap((n) => (n.t === "section" ? [n.title ?? "", ...sections(n.nodes)] : []));
const flowTitles = (nodes: ViewNode[], title: string): string[] => nodes.flatMap((n) => (n.t === "flow" && n.title === title ? n.items.map((i) => i.title) : n.t === "section" ? flowTitles(n.nodes, title) : []));

test("接下来: 待验收折在已完成前, 不进接下来", async () => {
  const { svc, ctx } = setup();
  const v = await renderBoard(svc, ME, ctx, page, NOW);
  expectView(v, { slot: "app.page" });
  const s = sections(v.nodes);
  assert.ok(s.includes("待验收 1 条"), JSON.stringify(s));
  assert.ok(s.indexOf("待验收 1 条") < s.findIndex((x) => x.startsWith("已完成")) || !s.some((x) => x.startsWith("已完成")));
  assert.ok(!flowTitles(v.nodes, "接下来").includes("修登录"));
});

test("看板: 按状态分列多一列待验收, 在已完成前", async () => {
  const { svc, ctx } = setup();
  const r = await actBoard(svc, ME, "pick", { axis: "state" }, ctx, page, NOW);
  const k = (r.view as PluginView).nodes.find((n): n is ViewKanbanNode => n.t === "kanban")!;
  const ids = k.columns.map((c) => c.id);
  assert.ok(ids.includes("needs_verify"), JSON.stringify(ids));
  assert.equal(k.columns.find((c) => c.id === "needs_verify")!.title, "待验收");
  assert.ok(ids.indexOf("needs_verify") < ids.indexOf("done") || !ids.includes("done"));
});
