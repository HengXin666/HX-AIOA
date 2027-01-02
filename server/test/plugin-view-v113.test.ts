import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  checkPluginView,
  confirmParts,
  downgradeReply,
  downgradeView,
  kitBuiltOn,
  kitGaps,
  lintPluginView,
  parseViewFeats,
  UI_KIT,
  VIEW_FEATS,
  VIEW_FEATS_V113,
  VIEW_NODE_TYPES,
  VIEW_SCHEMA,
  VIEW_V113_TYPES,
  VIEW_VERSION,
  type PluginView,
  type ViewNode,
} from "@hx-aioa/protocol";
import { expectView } from "./expect-view";

// 插件界面件 1.13: 样例两端渲染 (W4 / A2) 共读, legacy 是宿主给旧端降级后的样子
const read = (f: string) => JSON.parse(readFileSync(new URL(`../../protocol/fixtures/plugin-view/${f}`, import.meta.url), "utf8")) as unknown;
const FX = read("v113.json") as { feats: string[]; view: PluginView; legacy: PluginView };
const BAD = (read("v113-bad.json") as { cases: { name: string; node: object; err: string }[] }).cases;
const ALL = parseViewFeats(VIEW_FEATS.join(","));
const NONE = parseViewFeats(null);
const one = (n: object) => checkPluginView({ v: 1, nodes: [n] }).join("; ");
const act = { call: "go", label: "去" };

test("版本: 大版本仍是 1, 小版本 1.13; 新节点都进了 VIEW_NODE_TYPES 与能力标记, 都登记了 Kit 件 (Web 已做, 安卓记在 todo)", () => {
  assert.equal(VIEW_VERSION, 1);
  assert.equal(VIEW_SCHEMA, "1.13");
  for (const t of VIEW_V113_TYPES) {
    assert.ok(VIEW_NODE_TYPES.includes(t), t);
    assert.ok((VIEW_FEATS as readonly string[]).includes(t), t);
    const kit = UI_KIT.find((k) => k.nodes.includes(t));
    assert.ok(kit && kitBuiltOn(kit, "web") && !kitBuiltOn(kit, "android"), `${t} 的 Kit 件要 Web 已做, 安卓已画但截图未重截前记 todo`);
  }
  assert.deepEqual(kitGaps(VIEW_NODE_TYPES), []);
  assert.deepEqual(FX.feats, [...VIEW_FEATS_V113]);
  assert.equal(new Set(VIEW_FEATS).size, VIEW_FEATS.length, "能力标记不重名");
});

test("样例合法, 写法干净, expectView 过 (含旧端降级后也合法)", () => {
  assert.deepEqual(checkPluginView(FX.view), []);
  assert.deepEqual(lintPluginView(FX.view), []);
  expectView(FX.view, { slot: "app.page" });
  const json = JSON.stringify(FX.view);
  for (const t of VIEW_V113_TYPES) assert.ok(json.includes(`"t":"${t}"`), `样例要用到 ${t}`);
});

test("旧端降级: 等于样例 legacy, 只含老节点与老字段, 仍合法; key 保留", () => {
  const old = downgradeView(FX.view, NONE);
  assert.deepEqual(old, FX.legacy);
  assert.deepEqual(checkPluginView(old), []);
  const json = JSON.stringify(old);
  for (const t of VIEW_V113_TYPES) assert.ok(!json.includes(`"t":"${t}"`), t);
  for (const f of ["lead", "meta", "kbd", "ask", "pop", "layout", "icon\":\"server", "segments"]) assert.ok(!json.includes(`"${f}`), f);
  assert.equal((old.nodes[0] as ViewNode).key, "bar");
  assert.equal(old.nodes[0]!.t, "section");
});

test("旧端降级: 单系列的折线 / 面积 / 柱状退成老柱状图 (卡片插槽收它), 多系列与饼图退成表", () => {
  const chart = (kind: string, series: object[]): PluginView => ({ v: 1, nodes: [{ t: "chart", kind, title: "提交", labels: ["a", "b"], series } as never] });
  const one = [{ name: "提交", values: [1, 2] }];
  const bars = downgradeView(chart("area", one), NONE);
  assert.deepEqual(bars.nodes[0], { t: "bars", labels: ["a", "b"], series: [{ label: "提交", values: [1, 2] }], title: "提交" });
  expectView(bars, { slot: "overview.card" });
  assert.equal(downgradeView(chart("donut", one), NONE).nodes[0]!.t, "section");
  assert.equal(downgradeView(chart("line", [...one, { name: "失败", values: [0, 1] }]), NONE).nodes[0]!.t, "section");
  assert.equal(downgradeView(chart("line", [{ name: "差", values: [-1, 2] }]), NONE).nodes[0]!.t, "section");
});

test("新端带全部能力原样下发; 只带部分能力只降没带的", () => {
  assert.deepEqual(downgradeView(FX.view, ALL), FX.view);
  const part = downgradeView(FX.view, parseViewFeats("columns,metric,nope"));
  const cols = part.nodes[1] as Extract<ViewNode, { t: "columns" }>;
  assert.equal(cols.t, "columns");
  assert.equal(cols.nodes[0]!.t, "metric");
  assert.equal(cols.nodes[1]!.t, "progress", "没带 meter 的降成 progress");
  assert.equal(part.nodes[0]!.t, "section", "没带 toolbar 的降成一段");
});

test("降级细节: 分段退成自动提交的下拉表单 (同一个字段名), 确认框对象形退成问句 confirm, 头部动作挪到段尾, 计量取整", () => {
  const seg = downgradeView({ v: 1, nodes: [{ t: "segmented", id: "range", value: "b", items: [{ value: "a", label: "A" }, { value: "b", label: "B", count: "2" }], action: act }] }, NONE);
  assert.deepEqual(seg.nodes[0], { t: "form", id: "range", auto: true, fields: [{ name: "range", label: "range", type: "select", options: [{ value: "a", label: "A" }, { value: "b", label: "B 2" }], value: "b" }], actions: [act] });
  const asked = downgradeView({ v: 1, nodes: [{ t: "actions", items: [{ ...act, ask: { title: "删除令牌 a", text: "不能恢复。", yes: "删除", tone: "danger" } }] }] }, NONE);
  const a = (asked.nodes[0] as Extract<ViewNode, { t: "actions" }>).items[0]!;
  assert.equal(a.confirm, "删除令牌 a? 不能恢复。");
  assert.deepEqual(confirmParts(a.confirm!, a.label), { title: "删除令牌 a?", description: "不能恢复。" });
  assert.equal(a.yes, "删除");
  assert.equal(a.tone, "danger");
  const m = downgradeView({ v: 1, nodes: [{ t: "meter", value: 33.6, max: 70 }] }, NONE);
  assert.deepEqual(m.nodes[0], { t: "progress", i: 34, n: 70 });
  const empty = downgradeView({ v: 1, nodes: [{ t: "empty", key: "e", text: "还没有", title: "空", icon: "inbox" }] }, NONE);
  assert.deepEqual(empty.nodes[0], { t: "empty", text: "空: 还没有", key: "e" });
  const code = downgradeView({ v: 1, nodes: [{ t: "code", code: "x".repeat(900) }] }, NONE);
  assert.equal((code.nodes[0] as { text: string }).text.length, 500);
});

test("动作回包: toast 的 tone / undo 只给带 toastx 的端", () => {
  const r = { toast: "已删除", tone: "success" as const, undo: { call: "undo", label: "撤销" } };
  assert.deepEqual(downgradeReply(r, NONE), { toast: "已删除" });
  assert.deepEqual(downgradeReply(r, ALL), r);
});

for (const c of BAD) test(`坏样例: ${c.name}`, () => assert.ok(one(c.node).includes(c.err), one(c.node) || "没报错"));

test("层数与只读: columns 也算一层, pop 里的节点按层数查", () => {
  const deep = (d: number): object => (d === 0 ? { t: "text", text: "x" } : { t: "columns", cols: 2, nodes: [deep(d - 1)] });
  assert.equal(one(deep(3)), "");
  assert.match(one(deep(4)), /嵌套超过/);
  assert.equal(one({ t: "actions", items: [{ ...act, pop: [{ t: "section", nodes: [{ t: "text", text: "x" }] }] }] }), "");
  assert.match(one({ t: "actions", items: [{ ...act, pop: [{ t: "section", nodes: [{ t: "section", nodes: [{ t: "text", text: "x" }] }] }] }] }), /嵌套超过/);
});
