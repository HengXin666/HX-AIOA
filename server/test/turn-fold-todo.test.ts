import assert from "node:assert/strict";
import { test } from "node:test";
import { agentWorkOf, cardStep, parseProgressCard, PROGRESS_STEP_ITEMS, type ProgressCard } from "@hx-aioa/protocol";

// 进度卡带计划项时画成 To Do 清单 (回合卡收起 #827 已随 #904 去掉)
const base: ProgressCard = { issue: 9, agent: "a", state: "working", origin: "hark", at: 1 };

test("计划项解码时去空截长限条数", () => {
  const items = ["读", "", 3, "x".repeat(99), ...Array.from({ length: 30 }, (_, i) => `第${i}`)];
  const c = parseProgressCard({ ...base, step: { done: 1, total: 3, items } })!;
  assert.equal(c.step!.items!.length, PROGRESS_STEP_ITEMS);
  assert.equal(c.step!.items![0], "读");
  assert.equal(c.step!.items![1]!.length, 60);
});

test("To Do: 已做, 正在做, 待做; 心跳没带计划项时保留卡上的", () => {
  const c = cardStep({ ...base, step: { done: 0, total: 3, items: ["读", "写", "测"] } }, { kind: "agent", at: 2, step: { done: 1, total: 3 } });
  assert.deepEqual(c.step!.items, ["读", "写", "测"]);
  const w = agentWorkOf({ bot: { id: "a", card: c }, cards: [] })!;
  assert.deepEqual(w.todo!.map((t) => t.state), ["done", "now", "todo"]);
});
