import type { ViewNode } from "@hx-aioa/protocol";
import assert from "node:assert/strict";
import { test } from "node:test";

const { KIT_PLUGIN } = await import("@hx-aioa/protocol");
const { BUILT_KIT, KIT_SAMPLES, actGallery, renderGallery } = await import("../src/kit/gallery");
const { kitPlugin } = await import("../src/kit/plugin");
const { expectView } = await import("./expect-view");

const walk = (nodes: ViewNode[], out: ViewNode[] = []): ViewNode[] => {
  for (const n of nodes) {
    out.push(n);
    if (n.t === "section") walk(n.nodes, out);
    if (n.t === "tabs") for (const t of n.items) walk(t.nodes, out);
  }
  return out;
};

test("组件库: 目录里每个件都有样例, 样例用到了它对应的节点", () => {
  for (const k of BUILT_KIT) {
    const sample = KIT_SAMPLES[k.name];
    assert.ok(sample, `${k.name} 没有样例`);
    const types = new Set(walk(sample(0)).map((n) => n.t));
    for (const t of k.nodes) assert.ok(types.has(t), `${k.name} 的样例没有用到 ${t}`);
  }
});

test("组件库: 整页合法, 能挂 app.page, 没有写法告警", () => {
  const v = renderGallery();
  expectView(v, { slot: "app.page" });
  const titles = walk(v.nodes).flatMap((n) => (n.t === "section" && n.title ? [n.title] : []));
  for (const k of BUILT_KIT) assert.ok(titles.includes(k.name), `页面里没有 ${k.name}`);
});

test("组件库: 示例动作只回提示", () => {
  assert.equal(kitPlugin.id, KIT_PLUGIN);
  assert.equal(actGallery("demo", { what: "表单", name: "x" }).toast, "示例动作: 表单 (name=x)");
  assert.equal(actGallery("demo", {}).toast, "示例动作: demo");
});
