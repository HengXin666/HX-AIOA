import assert from "node:assert/strict";
import { test } from "node:test";
import { todosQuery, todosText } from "../src/ctx-todos.mjs";

// #2149: ctx todos 拼查询串与给人读的输出
test("ctx todos: 群与议题拼进查询串, 议题号可带 议题# 前缀, 都没有报错", () => {
  assert.equal(todosQuery("100008"), "/api/v1/ctx/todos?room=100008");
  assert.equal(todosQuery(undefined, "议题#30355"), "/api/v1/ctx/todos?topic=30355");
  assert.equal(todosQuery("100008", "12"), "/api/v1/ctx/todos?room=100008&topic=12");
  assert.throws(() => todosQuery(), /缺少群/);
  assert.throws(() => todosQuery("1", "abc"), /议题 id/);
});

test("ctx todos: 一行一条, 看板的活写派活方, 带议题号", () => {
  const text = todosText({ room: "100008", topic: 7, todos: [{ id: "a", title: "修齐", state: "done", prio: 2, topic: 7 }, { id: "b.ctx_1.k", title: "看板活", state: "hold", prio: 2, lead: "4B", topic: 7 }] });
  assert.equal(text, "议题#7 关联待办 2 条:\n  [已完成] P2 a 修齐 议题#7\n  [4B] [挂起] P2 b.ctx_1.k 看板活 议题#7");
  assert.equal(todosText({ room: "1", todos: [] }), "群 1 待办: 没有");
});
