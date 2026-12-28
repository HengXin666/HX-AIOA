import assert from "node:assert/strict";
import { test } from "node:test";
import { applyViewPatch, checkPluginView, checkViewPatch, type ViewNode } from "@hx-aioa/protocol";

const { ui } = await import("../src/plugins/sdk/view");

// 局部替换 (番剧第二轮): 节点 key, 回包 patch, 海报菜单, 乐观文案
const errs = (nodes: ViewNode[]) => checkPluginView(ui.view(nodes)).join("\n");
const cell = (id: string, on = false) => ({ id, label: id, on, action: ui.action("ep", id, { pending: "标记中" }) });

test("节点 key 在整个界面里唯一, 行的详情里的也算", () => {
  assert.equal(errs([ui.section("a", [ui.grid([cell("1")], { key: "eps" })], { key: "top" }), ui.stats([ui.cell("x", "1")], { key: "s" })]), "");
  assert.match(errs([ui.text("a", { key: "k" }), ui.section("b", [ui.text("c", { key: "k" })])]), /key "k" 重复/);
  assert.match(errs([ui.text("a", { key: "" })]), /key 是 1 到 64 字/);
  const row = { id: "r", title: "r", detail: [ui.text("d", { key: "k" })] };
  assert.match(errs([ui.list([row]), ui.text("a", { key: "k" })]), /key "k" 重复/);
});

test("海报菜单与乐观文案", () => {
  const p = { id: "1", title: "番", quick: ui.action("watch", "看完第 3 话", { pending: "标记中" }), menu: [ui.action("collect", "看过", { args: { type: 2 } })] };
  assert.equal(errs([ui.posters([p], undefined, { key: "wall" })]), "");
  assert.match(errs([ui.posters([{ ...p, menu: [] }])]), /menu 是 1 到 8 个动作/);
  assert.match(errs([ui.actions([ui.action("a", "b", { pending: "" })])]), /pending 是 1 到 20 字/);
});

test("patch: key 不重复, node 带同一 key 且合法, null 是删除", () => {
  assert.deepEqual(checkViewPatch([ui.patch("eps", ui.grid([cell("1", true)])), ui.patch("tip", null)]), []);
  assert.equal(ui.patch("eps", ui.text("x")).node?.key, "eps");
  assert.match(checkViewPatch([]).join(), /patch 是 1 到 50 项/);
  assert.match(checkViewPatch([ui.patch("a", null), ui.patch("a", null)]).join(), /重复/);
  assert.match(checkViewPatch([{ key: "a", node: ui.text("x") }]).join(), /node 要带同一个 key/);
  assert.match(checkViewPatch([ui.patch("a", { t: "text", text: 1 } as unknown as ViewNode)]).join(), /patch\[0\]\.nodes\[0\]/);
});

test("applyViewPatch 只换同 key 的节点, 别的子树原样保留; 找不到 key 回 null", () => {
  const keep = ui.section("简介", [ui.text("很长")], { fold: true });
  const v = ui.view([ui.tabs([ui.tab("doing", "在看", [ui.posters([], "空", { key: "wall" }), ui.text("提示", { key: "tip" })])]), keep]);
  const next = applyViewPatch(v, [ui.patch("wall", ui.posters([{ id: "1", title: "番" }])), ui.patch("tip", null)]);
  assert.ok(next);
  const tab = (next.nodes[0] as Extract<ViewNode, { t: "tabs" }>).items[0]!;
  assert.deepEqual(tab.nodes.map((n) => n.t), ["posters"]);
  assert.equal((tab.nodes[0] as Extract<ViewNode, { t: "posters" }>).items.length, 1);
  assert.equal(next.nodes[1], keep);
  assert.equal(applyViewPatch(v, [ui.patch("nope", null)]), null);
  assert.equal((v.nodes[0] as Extract<ViewNode, { t: "tabs" }>).items[0]!.nodes.length, 2);
});
