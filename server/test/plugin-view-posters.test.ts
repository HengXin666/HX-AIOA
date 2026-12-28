import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { checkPluginView, kitGaps, lintPluginView, UI_KIT, VIEW_NODE_TYPES, type PluginView } from "@hx-aioa/protocol";

// 插件界面 1.4 (#909): 媒体海报墙; 样例与 Web 截图同一份
const FX = JSON.parse(readFileSync(new URL("../../protocol/fixtures/plugin-view/posters.json", import.meta.url), "utf8")) as { view: PluginView };
const one = (p: object) => checkPluginView({ v: 1, nodes: [{ t: "posters", items: [p] }] }).join();
const ok = { id: "1", title: "葬送的芙莉莲" };

test("样例海报墙合法, 写法检查干净, posters 有 Kit 件 KitPoster", () => {
  assert.deepEqual(checkPluginView(FX.view), []);
  assert.deepEqual(lintPluginView(FX.view), []);
  assert.deepEqual(kitGaps(VIEW_NODE_TYPES), []);
  assert.ok(UI_KIT.find((k) => k.name === "KitPoster")?.nodes.includes("posters"));
});

test("只有 id 与 title 也合法; 不知道总数的进度只写 i", () => {
  assert.equal(one(ok), "");
  assert.equal(one({ ...ok, progress: { i: 42, label: "读到" } }), "");
  assert.equal(one({ ...ok, action: { call: "open", label: "打开" }, quick: { call: "watched", label: "看完第 5 集", args: { ep: 5 } } }), "");
  assert.equal(checkPluginView({ v: 1, nodes: [{ t: "posters", items: [], empty: "搜索没有结果" }] }).join(), "");
});

test("缺 id / title, 封面不是 https, 进度不是非负整数, 角标与动作不合法都报出来", () => {
  assert.match(one({ title: "x" }), /id 与 title/);
  assert.match(one({ ...ok, cover: "http://a/b.jpg" }), /https/);
  assert.match(one({ ...ok, cover: "data:image/png;base64,AA" }), /https/);
  assert.match(one({ ...ok, progress: { i: -1, n: 3 } }), /progress/);
  assert.match(one({ ...ok, progress: { i: 1, n: 1.5 } }), /progress/);
  assert.match(one({ ...ok, badge: { tone: "primary" } }), /badge/);
  assert.match(one({ ...ok, action: { label: "x" } }), /call/);
  assert.match(one({ ...ok, quick: { label: "看完第 5 集" } }), /call/);
  assert.match(checkPluginView({ v: 1, nodes: [{ t: "posters", items: {} }] }).join(), /数组/);
});

test("海报算进节点总数, 超过上限报错", () => {
  const items = Array.from({ length: 201 }, (_, i) => ({ id: String(i), title: "x" }));
  assert.match(checkPluginView({ v: 1, nodes: [{ t: "posters", items }] }).join(), /最多 200/);
});

test("动作图标走插件图标表", () => {
  const v = { v: 1, nodes: [{ t: "posters", items: [{ ...ok, action: { call: "open", label: "打开", icon: "not-an-icon" } }] }] } as PluginView;
  assert.match(lintPluginView(v).join(), /icon/);
});

test("第二版海报 (#2204): 状态标签, 右上角标, #标签, 提示与封面细条都合法; 不合法的报出来", () => {
  const v2 = { ...ok, tag: { text: "在看", on: true }, corner: "★ 7.8", tags: ["治愈", "奇幻"], hint: { text: "有新话", tone: "primary" }, progress: { i: 9, n: 12, at: "cover" } };
  assert.equal(one(v2), "");
  assert.match(one({ ...ok, tag: { on: true } }), /tag/);
  assert.match(one({ ...ok, tags: ["a", "b", "c", "d"] }), /tags/);
  assert.match(one({ ...ok, tags: [""] }), /tags/);
  assert.match(one({ ...ok, progress: { i: 1, n: 2, at: "below" } }), /at 只能是 cover/);
  assert.match(one({ ...ok, hint: { tone: "primary" } }), /hint/);
});
