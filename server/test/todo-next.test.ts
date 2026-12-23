import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { afterError, checkTodoBody, nextOrder, parseTodoInput, todoFlow, type TodoFlow, type TodoItem } from "@hx-aioa/protocol";

// #1100 先后依赖与「接下来」: 样例与安卓单测同一份
type Fixture = { items: TodoItem[]; flow: Record<string, TodoFlow>; next: string[]; afterError: { id: string; after: string[]; error: string | null }[] };
const FX = JSON.parse(readFileSync(new URL("../../protocol/fixtures/todo/next.json", import.meta.url), "utf8")) as Fixture;

test("todoFlow 按样例给出每条的状态, 等谁, 解锁谁", () => {
  assert.deepEqual(Object.fromEntries(todoFlow(FX.items)), FX.flow);
});

test("nextOrder 只排现在能做的, 顺序与样例一致", () => {
  const flow = todoFlow(FX.items);
  assert.deepEqual(nextOrder(FX.items, flow).map((t) => t.id), FX.next);
});

test("完成前置后, 后续立刻进入接下来", () => {
  const items = FX.items.map((t) => (t.id === "a" ? { ...t, state: "done" as const } : t));
  const ids = nextOrder(items, todoFlow(items)).map((t) => t.id);
  assert.ok(ids.includes("c") && ids.includes("d"));
  assert.equal(todoFlow(items).get("g")?.status, "hold");
});

test("afterError 拦自己, 超量与成环, 不存在的前置放行", () => {
  for (const c of FX.afterError) assert.equal(afterError(FX.items, c.id, c.after), c.error, `${c.id} <- ${c.after.join(",")}`);
});

test("parseTodoInput 收 after: 去重, null 清掉, 拦自己与非数组", () => {
  assert.deepEqual(parseTodoInput({ id: "x", after: ["a", "a", "b"] }), { id: "x", after: ["a", "b"] });
  assert.deepEqual(parseTodoInput({ id: "x", after: null }), { id: "x", after: null });
  assert.equal(parseTodoInput({ id: "x", after: ["x"] }), "after 不能含自己");
  assert.equal(parseTodoInput({ id: "x", after: "a" }), "after 是前置待办 id 的数组");
});

test("checkTodoBody 校验 after 与 bid", () => {
  const b = { channel: "g1", title: "t", state: "open", prio: 2, created: 1 };
  assert.equal(checkTodoBody("g1:x", { ...b, after: ["a"], bid: "w1" }), null);
  assert.equal(checkTodoBody("g1:x", { ...b, after: ["x"] }), "after 不能含自己");
  assert.match(checkTodoBody("g1:x", { ...b, after: Array.from({ length: 21 }, (_, i) => `p${i}`) }) ?? "", /最多 20/);
});
