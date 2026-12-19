import assert from "node:assert/strict";
import { test } from "node:test";
import { agentWorkOf, cardStep, parseProgressCard, PROGRESS_STEP_ITEMS, turnFoldBrief, turnFoldLine, turnFolds, type MsgCard, type ProgressCard } from "@hx-aioa/protocol";

// #827: 同一 Agent 已结束的回合卡只留最新一张; 进度卡带计划项时画成 To Do 清单
const card = (state: MsgCard["state"], title: string): MsgCard => ({ state, parts: [], face: { title, state: { label: state, tone: "muted" }, series: 1, at: 1, facts: [] } });

test("每个 Agent 只收起最新一张之前已结束的回合", () => {
  const f = turnFolds([
    { seq: 1, from: "a", card: card("done", "甲") },
    { seq: 2, from: "b", card: card("done", "乙") },
    { seq: 3, from: "a", card: card("going", "丙") },
    { seq: 4, from: "a", card: card("error", "丁") },
    { seq: 5, from: "x", card: null },
  ]);
  assert.deepEqual([...f.hidden].sort(), [1]);
  assert.deepEqual([...f.under], [[4, [1]]]);
});

test("没有旧的已结束回合时什么都不收", () => {
  const f = turnFolds([{ seq: 1, from: "a", card: card("done", "甲") }]);
  assert.equal(f.hidden.size, 0);
});

test("收起那行写个数, 完成出错各几个, 最近一回合的结果", () => {
  const ok: MsgCard = { ...card("done", "甲"), parts: [{ type: "markdown", text: "做完了\n第二行" }, { type: "note", tone: "info", text: "补一句", ins: 9 }] };
  const bad: MsgCard = { ...card("error", "乙"), parts: [{ type: "note", tone: "danger", text: "网关断开, 后面的内容没取到" }] };
  assert.deepEqual(turnFoldBrief(ok), { title: "甲", state: "done", result: "做完了" });
  assert.equal(turnFoldLine([turnFoldBrief(ok), turnFoldBrief(bad)]), "更早 2 个回合 · 完成 1, 出错 1 · 最近出错: 网关断开, 后面的内容没取到");
  assert.equal(turnFoldLine([turnFoldBrief(card("done", "丙"))]), "更早 1 个回合 · 完成 1 · 最近: 丙");
  assert.equal(turnFoldBrief({ ...card("done", "x"), parts: [{ type: "markdown", text: "y".repeat(40) }] }).result, "y".repeat(28) + "…");
});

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
