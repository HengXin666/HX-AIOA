import assert from "node:assert/strict";
import { test } from "node:test";
import { textOf } from "../src/format.mjs";

const ev = (kind, title, summary) => ({ kind, data: { title, summary } });

test("正文拼接与协议 messageText 一致: 去重首段, 报告带标题, 去首尾空白 (#679)", () => {
  assert.equal(textOf(ev("event", "第一段", "第一段\n\n第二段")), "第一段\n\n第二段");
  assert.equal(textOf(ev("event", "外部写入", "外部写入\n第二行\n")), "外部写入\n第二行");
  assert.equal(textOf(ev("event", "构建失败", "main 上第 3 步")), "构建失败\nmain 上第 3 步");
  assert.equal(textOf(ev("event", "单行")), "单行");
  assert.equal(textOf(ev("report", "昨日日报", "昨日日报: 1.2 万次\n")), "昨日日报\n昨日日报: 1.2 万次");
});
