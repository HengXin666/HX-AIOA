import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { checkPluginView, confirmParts, kitGaps, lintPluginView, THEME_SERIES, VIEW_CARD_STATE, VIEW_CARD_STATES, VIEW_NODE_TYPES, viewSeriesOf, type PluginView } from "@hx-aioa/protocol";

// 插件界面 1.3 (#612): Agent 卡片, 分组头, 时间线, 文件片, 需要你看, 自上次查看以来, 行尾常显动作; 样例与两端渲染自测同一份
const FX = JSON.parse(readFileSync(new URL("../../protocol/fixtures/plugin-view/agents.json", import.meta.url), "utf8")) as { now: number; view: PluginView };
const view = (nodes: unknown[]) => ({ v: 1, nodes });
const card = { id: "a", title: "p2", state: "doing" };

test("样例界面合法, 写法检查干净, 每种节点都有 Kit 件", () => {
  assert.deepEqual(checkPluginView(FX.view), []);
  assert.deepEqual(lintPluginView(FX.view), []);
  assert.deepEqual(kitGaps(VIEW_NODE_TYPES), []);
});

test("状态词一张表: 在做 / 等待 / 空闲 / 已结束", () => {
  assert.deepEqual(VIEW_CARD_STATES.map((s) => VIEW_CARD_STATE[s].label), ["在做", "等待", "空闲", "已结束"]);
});

test("卡片: 缺 state 或认不出, plan 的 n 为 0, detail 没有 fold, actions 超过 3 个都报出来", () => {
  const errs = (c: object) => checkPluginView(view([{ t: "cards", items: [c] }]));
  assert.deepEqual(errs(card), []);
  assert.match(errs({ ...card, state: "busy" }).join(), /state/);
  assert.match(errs({ id: "a", title: "p2" }).join(), /state/);
  assert.match(errs({ ...card, plan: { i: 0, n: 0, step: "x" } }).join(), /plan/);
  assert.match(errs({ ...card, detail: [{ t: "text", text: "x" }] }).join(), /fold/);
  assert.match(errs({ ...card, now: { label: "x" } }).join(), /now/);
  const a = { call: "x", label: "x" };
  assert.match(errs({ ...card, actions: [a, a, a, a] }).join(), /最多 3/);
});

test("分组头, 时间线, 文件片, 需要你看, 自上次查看以来: 缺必填字段报错", () => {
  const one = (n: object) => checkPluginView(view([n])).join();
  assert.match(one({ t: "group", nodes: [] }), /group/);
  assert.match(one({ t: "rail", items: [{ id: "1", text: "x" }] }), /时间线/);
  assert.match(one({ t: "rail", items: [], peek: 0 }), /peek/);
  assert.match(one({ t: "chips", items: [1] }), /chips/);
  assert.match(one({ t: "attention", rows: [{ id: "1", who: "a", text: "x" }] }), /who, what/);
  assert.match(one({ t: "digest", items: [] }), /digest/);
  assert.equal(one({ t: "attention", rows: [] }), "");
});

test("行尾常显: pin 要 1 到 3 个 actions", () => {
  const row = (r: object) => checkPluginView(view([{ t: "list", rows: [{ id: "r", title: "t", ...r }] }])).join();
  const a = { call: "x", label: "x" };
  assert.equal(row({ pin: true, actions: [a, a, a] }), "");
  assert.match(row({ pin: true }), /pin/);
  assert.match(row({ pin: true, actions: [a, a, a, a] }), /pin/);
  // pin 行不展开, 带了只有点开才看得到的内容就报
  assert.match(row({ pin: true, actions: [a], detail: [{ t: "text", text: "x" }] }), /不展开/);
  assert.match(row({ pin: true, actions: [a], links: [{ label: "x", url: "https://a.b" }] }), /不展开/);
});

test("系列色: 同一个 id 永远同一号, 落在 THEME_SERIES 里, 与两端同序", () => {
  assert.deepEqual([...THEME_SERIES], ["info", "chart3", "chart2", "chart4", "chart5"]);
  for (const id of ["oa_2/p2", "hark/home", "", "令牌 a"]) {
    const n = viewSeriesOf(id);
    assert.equal(viewSeriesOf(id), n);
    assert.ok(Number.isInteger(n) && n >= 0 && n < THEME_SERIES.length, id);
  }
  assert.notEqual(new Set(["a", "b", "c", "d", "e", "f", "g", "h"].map(viewSeriesOf)).size, 1);
});

test("分组头的图标不在 UI_ICONS 里告警", () => {
  assert.match(lintPluginView(view([{ t: "group", title: "g", icon: "rocket", nodes: [] }]) as PluginView).join(), /\[icon\]/);
});

test("确认文字: 问句是标题, 其余是后果; 没有问句时标题是动作名", () => {
  assert.deepEqual(confirmParts("删除令牌 oa_2? 不能恢复。", "删除"), { title: "删除令牌 oa_2?", description: "不能恢复。" });
  assert.deepEqual(confirmParts("会断开连接", "删除"), { title: "删除", description: "会断开连接" });
});
