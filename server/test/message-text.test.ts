import assert from "node:assert/strict";
import { test } from "node:test";
import { messageText } from "@hx-aioa/protocol";
import { textToEventData } from "../src/legacy";

const MULTI = "@产品经理 我想重构一下整体的 UI。\n\n你可以去看一下 HX-UI 那边。";

test("多行文本消息拼回正文时首行只出现一次 (#676)", () => {
  const d = textToEventData(MULTI);
  assert.equal(d.title, "@产品经理 我想重构一下整体的 UI。");
  assert.equal(messageText(d), MULTI);
});

test("标题与摘要不重叠时两段都保留", () => {
  assert.equal(messageText({ title: "构建失败", summary: "main 上第 3 步" }), "构建失败\nmain 上第 3 步");
  assert.equal(messageText({ title: "单行" }), "单行");
  assert.equal(messageText({ title: "", summary: "只有摘要" }), "只有摘要");
});
