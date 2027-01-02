import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { checkPluginView, heatLevel, heatPad, type GithubHeatmap, type GithubTrendPoint, type GithubTrendResult, type PluginView } from "@hx-aioa/protocol";
import { HEAT_COLL, heatChanged, heatNodes, heatStreak } from "../src/github/heat-view";
import { dailyView } from "../src/github/trend-view";
import { recentDates } from "../src/github/heatmap";
import { expectView } from "./expect-view";

// #1196 (H9 第四块): 提交热力由服务端出, 并进每日动态卡 (overview.card, 每个插件最多 2 张); 两端不再手写热力卡。样例 JSON 给 Web ?pvmock&ghh 与安卓 PluginViewGhHeatTest 截图
const FX_URL = new URL("../../protocol/fixtures/plugin-view/github-heat.json", import.meta.url);
const TODAY = "2026-12-24";
const dates = recentDates(TODAY);
// 工作日多, 周末少, 隔几天断一次; 最后三天连续有提交
const counts = dates.map((_, i) => (i % 11 === 5 ? 0 : i % 7 >= 5 ? i % 3 : 1 + ((i * 7) % 9)));
counts[counts.length - 4] = 0;
counts[counts.length - 1] = 6;
const DATA: GithubHeatmap = { days: dates.map((date, i) => ({ date, commits: counts[i]! })), updated: 0, years: [2026, 2025], backfill: { done: true, repos: 4, pending: 0, oldest: "2023-02-11" } };

const ZERO: Omit<GithubTrendPoint, "label"> = { commits: 0, prOpened: 0, prMerged: 0, prClosed: 0, issueOpened: 0, issueClosed: 0, issueDropped: 0, prComments: 0, issueComments: 0, reviews: 0 };
const d14 = counts.slice(-14);
const TREND: GithubTrendResult = {
  login: "HengXin666",
  days: { points: dates.slice(-14).map((label, i) => ({ ...ZERO, label, commits: d14[i]!, prMerged: i % 3 === 0 ? 1 : 0, prOpened: i % 4 === 1 ? 1 : 0, issueClosed: i % 5 === 0 ? 1 : 0 })), received: 0 },
  weeks: { points: [], received: 0 },
  created: [],
  starred: [],
  backfill: { done: true },
};

test("有提交: 一个热力格, 标题行写范围与合计, 说明写本周, 连续, 最高一天, 亮了几天与回填; 高亮今天", () => {
  const [h, ...rest] = heatNodes(DATA, TODAY);
  assert.equal(rest.length, 0);
  assert.ok(h?.t === "heat");
  assert.equal(h.start, dates[0]);
  assert.equal(heatPad(h.start), 0, "最近窗口补齐到周一");
  assert.equal(h.values.length, dates.length);
  assert.equal(h.focus, dates.length - 1);
  assert.equal(h.value, `近 ${dates.length} 天 ${counts.reduce((a, b) => a + b, 0)} 次`);
  assert.match(h.note ?? "", /本周 \d+ 次 · 连续 3 天 · 最高 \d\d-\d\d · \d+ 次 · 亮了 \d+ 天; 历史已补全, 最早到 2023-02-11/);
  assert.match(JSON.stringify(heatNodes({ ...DATA, backfill: { done: false, repos: 4, pending: 3 } }, TODAY)), /正在补全部历史, 还剩 3 \/ 4 个仓库/);
  assert.deepEqual(heatNodes({ ...DATA, days: dates.map((date) => ({ date, commits: 0 })) }, TODAY), []);
});

test("并进每日动态卡: 合计一排下面是热力, 再是柱状图; 走势全空时只出热力, 两样都空才是空态; 数据变了重取", () => {
  const heat = heatNodes(DATA, TODAY);
  const v = dailyView(TREND, heat);
  expectView(v, { slot: "overview.card" });
  assert.deepEqual(v.refresh, { data: true });
  assert.deepEqual(v.nodes.slice(0, 4).map((n) => n.t), ["metric", "stats", "heat", "bars"]);
  const quietTrend: GithubTrendResult = { ...TREND, days: { points: TREND.days.points.map((p) => ({ ...ZERO, label: p.label })), received: 0 } };
  const filling = dailyView(quietTrend, heatNodes({ ...DATA, backfill: { done: false, repos: 4, pending: 3 } }, TODAY));
  expectView(filling, { slot: "overview.card" });
  assert.deepEqual(filling.nodes.map((n) => n.t), ["heat"]);
  const off = dailyView({ ...TREND, login: "", days: { points: [], received: 0 } }, []);
  assert.match(off.nodes[0]!.t === "empty" ? off.nodes[0]!.text : "", /授权/);
  const fx = { _: "#1196 每日动态卡 (提交热力 + 每日柱状图) 界面样例 (server/test/github-heat-view.test.ts 出的真界面, GH_FX=1 重新生成); Web ?pvmock&ghh 与安卓 PluginViewGhHeatTest 截图用", data: v, filling, off };
  if (process.env.GH_FX) writeFileSync(FX_URL, `${JSON.stringify(fx, null, 1)}\n`);
  const saved = JSON.parse(readFileSync(FX_URL, "utf8")) as Record<string, PluginView>;
  assert.deepEqual(saved.data, fx.data);
});

test("连续天数: 今天还没提交从昨天往前数", () => {
  const by = new Map([["2026-12-21", 1], ["2026-12-22", 2], ["2026-12-23", 1]]);
  assert.equal(heatStreak(by, "2026-12-23"), 3);
  assert.equal(heatStreak(by, "2026-12-24"), 3);
  assert.equal(heatStreak(by, "2026-12-25"), 0);
});

test("heat 节点校验与档位: start 是日期, values 不小于 0, focus 在范围内; 档位按最大值向上取整", () => {
  const v = (n: object): PluginView => ({ v: 1, nodes: [{ t: "heat", start: "2026-12-21", values: [0, 1, 4], ...n } as never] });
  assert.deepEqual(checkPluginView(v({})), []);
  assert.ok(checkPluginView(v({ start: "12-21" })).length);
  assert.ok(checkPluginView(v({ values: [1, -1] })).length);
  assert.ok(checkPluginView(v({ focus: 3 })).length);
  assert.ok(checkPluginView(v({ values: Array(372).fill(1) })).length);
  assert.deepEqual([0, 1, 2, 3, 8].map((x) => heatLevel(x, 8)), [0, 1, 1, 2, 4]);
  assert.equal(heatPad("2026-12-21"), 0);
  assert.equal(heatPad("2026-12-27"), 6);
});

test("同步或每日刷新完一个账号: 推 pdata_sync (coll heat)", () => {
  const frames: unknown[] = [];
  const core = { users: { ownerId: () => "u1" }, sockets: { clients: () => [] }, l2a: { publish: (_u: string, _e: string, d: unknown) => frames.push(d) } } as never;
  heatChanged(core, "u1");
  assert.deepEqual(frames.map((f) => (f as { coll: string }).coll), [HEAT_COLL]);
});
