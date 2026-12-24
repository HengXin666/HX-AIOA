import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_KANBAN_COLS, SLOTS, checkPluginView, checkSlotView, type PluginView } from "@hx-aioa/protocol";
import { ui } from "../src/plugins/sdk/view";

// #1308 (H9 todo 看板前置): 看板节点 kanban 的形状校验; 两端 KitKanban 画, 动作补 id / to
const act = (call: string) => ({ call, label: call });
const board = (cols = [{ id: "todo", title: "待办", cards: [{ id: "a", title: "写协议", ring: "danger" as const }] }, { id: "done", title: "完成", tone: "success" as const, cards: [{ id: "b", title: "截图", done: true, badge: { text: "Web" } }] }]): PluginView =>
  ui.view([ui.kanban(cols, { title: "看板", check: act("check"), open: act("open"), move: act("move") })]);

test("看板: 合法的列与卡片过校验, 列 id 与卡片 id 都不能重复", () => {
  assert.deepEqual(checkPluginView(board()), []);
  assert.notDeepEqual(checkPluginView(board([{ id: "x", title: "A", cards: [] }, { id: "x", title: "B", cards: [] }])), []);
  assert.notDeepEqual(checkPluginView(board([{ id: "x", title: "A", cards: [{ id: "a", title: "1" }] }, { id: "y", title: "B", cards: [{ id: "a", title: "2" }] }])), []);
});

test("看板: 列数有上限, 卡片要有 id 与 title, tone / done / badge 要对", () => {
  const many = Array.from({ length: MAX_KANBAN_COLS + 1 }, (_, i) => ({ id: `c${i}`, title: `列 ${i}`, cards: [] }));
  assert.notDeepEqual(checkPluginView(board(many)), []);
  const bad = (card: Record<string, unknown>) => checkPluginView(board([{ id: "x", title: "A", cards: [card as never] }]));
  assert.notDeepEqual(bad({ id: "a" }), []);
  assert.notDeepEqual(bad({ id: "a", title: "t", tone: "pink" }), []);
  assert.notDeepEqual(bad({ id: "a", title: "t", done: "yes" }), []);
  assert.notDeepEqual(bad({ id: "a", title: "t", badge: { tone: "danger" } }), []);
  assert.notDeepEqual(checkPluginView(ui.view([{ t: "kanban", columns: [], move: { label: "x" } } as never])), []);
});

test("看板不进卡片插槽 (总览卡, 仓库详情只收小件); 整页与面板能放", () => {
  assert.ok(checkSlotView("overview.card", board()).length > 0);
  assert.deepEqual(checkSlotView("app.page", board()), []);
  assert.ok(!(SLOTS["repo.detail"].nodes as readonly string[]).includes("kanban"));
});
