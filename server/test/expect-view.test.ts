import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_VIEW_LIST, MAX_VIEW_TEXT } from "@hx-aioa/protocol";
import { ui } from "../src/plugins/sdk/view";
import { expectView, overList, overText } from "./expect-view";

// 按上限填满的写法 (#2272): 插件拿到超长数据也要在渲染处截到协议上限, 否则 expectView 抛 "界面不合法"
test("超长文本与超长列表不截断时 expectView 报错, 截到上限后通过", () => {
  const rows = overList((i) => ({ id: `r${i}`, title: `第 ${i} 行` }));
  assert.ok(overText().length > MAX_VIEW_TEXT && rows.length > MAX_VIEW_LIST);
  assert.throws(() => expectView(ui.view([ui.text(overText())])));
  assert.throws(() => expectView(ui.view([ui.list(rows)])));
  expectView(ui.view([ui.text(overText().slice(0, MAX_VIEW_TEXT)), ui.list(rows.slice(0, MAX_VIEW_LIST))]));
});
