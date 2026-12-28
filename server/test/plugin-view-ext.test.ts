import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPluginView, type ViewNode } from "@hx-aioa/protocol";

const { ui } = await import("../src/plugins/sdk/view");

// 插件界面的通用能力 (#2204): 动作下拉, 确认框第二选项与确认键文字, 格子菜单, 星级字段, 弹层表单, 插件主色
const errs = (nodes: ViewNode[], extra: Record<string, unknown> = {}) => checkPluginView({ ...ui.view(nodes), ...extra }).join("\n");

test("动作下拉: menu 是 1 到 8 个动作, 不能再嵌套; alt 与 yes 只在写了 confirm 时用", () => {
  const item = ui.action("collect", "看过", { confirm: "改成看过? 还有 3 话没看。", args: { type: 2, all: true } });
  const ok = { ...ui.action("status", "● 在看 ▾"), menu: [ui.action("collect", "想看"), { ...item, yes: "全部标看过", alt: ui.action("collect", "只改状态") }] };
  assert.equal(errs([ui.actions([ok])]), "");
  assert.match(errs([ui.actions([{ ...ui.action("s", "x"), menu: [] }])]), /menu 是 1 到 8 个动作/);
  assert.match(errs([ui.actions([{ ...ui.action("s", "x"), menu: [{ ...ui.action("a", "b"), menu: [ui.action("c", "d")] }] }])]), /不能再带 menu/);
  assert.match(errs([ui.actions([{ ...ui.action("s", "x"), alt: ui.action("a", "b") }])]), /alt 只在写了 confirm 时用/);
  assert.match(errs([ui.actions([{ ...ui.action("s", "x"), yes: "好" }])]), /yes 是确认键文字/);
});

test("格子菜单与星级字段, 弹层表单, 插件主色", () => {
  assert.equal(errs([ui.grid([{ id: "1", label: "1" }], { menu: [ui.action("ep.mark", "只标这一话看过")] })]), "");
  assert.match(errs([ui.grid([{ id: "1", label: "1" }], { menu: [] })]), /menu 是 1 到 8 个动作/);
  const stars = (value: number, max?: number) => ui.form("r", [{ name: "rate", label: "评分", type: "stars", value, ...(max ? { max } : {}) }], [ui.action("save", "保存")], false, "★ 打分");
  assert.equal(errs([stars(8)]), "");
  assert.match(errs([stars(11)]), /stars 的 max 是 1 到 10/);
  assert.match(errs([stars(3, 20)]), /stars 的 max/);
  assert.match(errs([{ ...stars(1), quick: true } as ViewNode]), /sheet 是弹层按钮的文字|quick 表单/);
  assert.equal(errs([ui.text("x")], { accent: "#ff88ff" }), "");
  assert.match(errs([ui.text("x")], { accent: "pink" }), /accent 不是 #RRGGBB/);
});
