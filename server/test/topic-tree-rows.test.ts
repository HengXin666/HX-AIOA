import assert from "node:assert/strict";
import { test } from "node:test";
import { topicTreeView, type TopicChild } from "../../protocol/src/v1/topic-tree";

// #2543 议题卡 "关卡" 与 "子项" 两行的显示模型; 安卓 TopicModelTest 的 子项与关卡 用同一组例子
const kids: TopicChild[] = [
  { id: "a", title: "协议加字段", state: "done", who: "甲" },
  { id: "b", title: "服务端接线", state: "doing", who: "乙", issue: 2495, after: ["a"] },
  { id: "c", title: "两端界面", state: "open", after: ["a", "b"] },
  { id: "d", title: "截图", state: "needs_verify", who: "丙" },
  { id: "e", title: "文档", state: "hold" },
];

test("子项按在做到做完排, 次行写谁 · issue · 等没做完的前置", () => {
  const v = topicTreeView({ children: kids });
  assert.equal(v.summary, "子项 1/5 完成");
  assert.deepEqual(
    v.rows.map((r) => [r.id, r.state, r.tone, r.sub]),
    [
      ["b", "进行中", "primary", "乙 · issue #2495"],
      ["d", "待验收", "default", "丙"],
      ["e", "挂起", "warning", ""],
      ["c", "待进行", "muted", "等 服务端接线"],
      ["a", "已完成", "success", "甲"],
    ],
  );
  assert.equal(v.gate, undefined);
});

test("关卡: 待评审黄, 点头绿带人与时间, 要改红; 没子项没关卡时两行都空", () => {
  assert.deepEqual(topicTreeView({ gate: { kind: "review", state: "pending" } }).gate, { text: "待评审", tone: "warning" });
  assert.deepEqual(topicTreeView({ gate: { kind: "review", state: "approved", by: "HX", at: 5 } }).gate, { text: "已点头", tone: "success", by: "HX", at: 5 });
  assert.equal(topicTreeView({ gate: { kind: "review", state: "changes", by: "HX", at: 6 } }).gate?.tone, "danger");
  const none = topicTreeView({});
  assert.deepEqual([none.summary, none.rows, none.gate], ["", [], undefined]);
});
