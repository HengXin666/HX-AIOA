import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { checkPluginView, checkSlotView, downgradeView, type GithubTrendPoint, type GithubTrendResult, type PluginView } from "@hx-aioa/protocol";
import { TREND_COLL, dailyView, trendChanged } from "../src/github/trend-view";
import { expectView } from "./expect-view";

// #1259 (H9 第三块): 每日柱状图由服务端出, 挂 overview.card; 两端不再手写走势卡。样例 JSON 给 Web ?pvmock&ghd 与安卓 PluginViewGhDailyTest 截图
const FX_URL = new URL("../../protocol/fixtures/plugin-view/github-daily.json", import.meta.url);
const ZERO: Omit<GithubTrendPoint, "label"> = { commits: 0, prOpened: 0, prMerged: 0, prClosed: 0, issueOpened: 0, issueClosed: 0, issueDropped: 0, prComments: 0, issueComments: 0, reviews: 0 };
const COMMITS = [3, 5, 0, 8, 12, 6, 4, 0, 14, 7, 11, 5, 13, 6];
const day = (i: number) => `2026-12-${String(11 + i).padStart(2, "0")}`;
const days = COMMITS.map((c, i) => ({ ...ZERO, label: day(i), commits: c, prMerged: i % 3 === 0 ? 1 : 0, prOpened: i % 4 === 1 ? 2 : 0, prClosed: i === 9 ? 1 : 0, issueOpened: i % 5 === 2 ? 1 : 0, issueClosed: i % 6 === 0 ? 2 : 0, prComments: i % 2, issueComments: i === 12 ? 3 : 0 }));
const weeks = [20, 31, 18, 44, 39, 52, 27, 61, 48, 33, 57, 41].map((c, i) => ({ ...ZERO, label: `2026-${i < 3 ? "10" : i < 7 ? "11" : "12"}-${String(1 + ((i * 7) % 28)).padStart(2, "0")}`, commits: c }));
const DATA: GithubTrendResult = { login: "HengXin666", days: { points: days, received: 9 }, weeks: { points: weeks, received: 20 }, created: [], starred: [], backfill: { done: true } };

test("有动静: 一排合计, 14 天提交 (日均虚线, 最多那天), PR / Issue 堆叠, 评论, 12 周; 数据变了重取, 不定时拉", () => {
  const v = dailyView(DATA);
  expectView(v, { slot: "overview.card" });
  assert.deepEqual(v.refresh, { data: true });
  // 1.13 (#2438): 14 天提交是指标卡, 带每天的小走势, 日均写在提示
  const m = v.nodes[0]!;
  assert.ok(m.t === "metric");
  assert.deepEqual([m.label, m.value, m.unit, m.hint, m.spark], ["14 天提交", "94", "次", "日均 6.7", COMMITS]);
  const stats = v.nodes.find((n) => n.t === "stats");
  assert.deepEqual(stats?.t === "stats" && stats.items.map((c) => [c.label, c.value]), [["PR 合入", "5"], ["Issue 关闭", "6"]]);
  const chart = v.nodes.find((n) => n.t === "chart");
  assert.ok(chart?.t === "chart");
  assert.deepEqual([chart.kind, chart.title, chart.labels.length, chart.series[0]!.values.length], ["area", "近 12 周提交 · 471 次", 12, 12]);
  const bars = v.nodes.filter((n) => n.t === "bars");
  assert.deepEqual(bars.map((b) => b.t === "bars" && [b.title, b.value, b.series.length, b.labels.length]), [["提交", "94 次", 1, 14], ["PR", "5 合入", 3, 14], ["Issue", "6 关闭", 3, 14], ["评论", "10 条", 1, 14]]);
  const c = bars[0]!;
  assert.ok(c.t === "bars");
  assert.equal(c.avg, 6.7);
  assert.equal(c.labels[0], "12-11");
  assert.match(c.note ?? "", /最多 12-19 · 14 次/);
});

test("只有提交, 还在补历史, 什么都没有, 没授权: 不出空图, 各写原因", () => {
  const only = dailyView({ ...DATA, days: { points: days.map((p) => ({ ...ZERO, label: p.label, commits: p.commits })), received: 0 }, backfill: { done: false } });
  expectView(only, { slot: "overview.card" });
  assert.deepEqual(only.nodes.filter((n) => n.t === "bars").map((b) => b.t === "bars" && b.title), ["提交"]);
  assert.ok(only.nodes.some((n) => n.t === "chart"));
  assert.match(JSON.stringify(only), /正在补更早的记录/);
  const quiet = dailyView({ ...DATA, days: { points: days.map((p) => ({ ...ZERO, label: p.label })), received: 0 }, weeks: { points: [], received: 0 } });
  expectView(quiet, { slot: "overview.card" });
  assert.equal(quiet.nodes[0]!.t, "empty");
  const off = dailyView({ ...DATA, login: "", days: { points: [], received: 0 }, weeks: { points: [], received: 0 } });
  assert.match(off.nodes[0]!.t === "empty" ? off.nodes[0]!.text : "", /授权/);
  const fx = { _: "#1259 每日柱状图界面样例 (server/test/github-daily-view.test.ts 出的真界面, GH_FX=1 重新生成); Web ?pvmock&ghd 与安卓 PluginViewGhDailyTest 截图用", data: dailyView(DATA), only, off };
  if (process.env.GH_FX) writeFileSync(FX_URL, `${JSON.stringify(fx, null, 1)}\n`);
  const saved = JSON.parse(readFileSync(FX_URL, "utf8")) as Record<string, PluginView>;
  assert.deepEqual(saved.data, fx.data);
});

test("老端 (没带 vf): 指标卡退成单格 stats, 面积图退成老柱状图, 卡片插槽仍收", () => {
  const old = downgradeView(dailyView(DATA), new Set());
  // 旧端多一排 stats (指标卡降级那格), 只核合法与卡片插槽, 不跑写法告警
  assert.deepEqual([...checkPluginView(old), ...checkSlotView("overview.card", old)], []);
  assert.deepEqual(old.nodes.slice(0, 2).map((n) => n.t), ["stats", "stats"]);
  const head = old.nodes[0]!;
  assert.ok(head.t === "stats" && head.items[0]!.value === "94 次" && head.items[0]!.hint === "日均 6.7");
  const weeks = old.nodes.at(-1)!;
  assert.ok(weeks.t === "bars" && weeks.title === "近 12 周提交 · 471 次" && weeks.labels.length === 12);
});

test("bars 节点校验: 值与标签一样长, 系列 1 到 4 个, focus 在范围内", () => {
  const v = (n: object): PluginView => ({ v: 1, nodes: [{ t: "bars", labels: ["a", "b"], series: [{ label: "x", values: [1, 2] }], ...n } as never] });
  assert.deepEqual(checkPluginView(v({})), []);
  assert.ok(checkPluginView(v({ series: [{ label: "x", values: [1] }] })).length);
  assert.ok(checkPluginView(v({ series: [] })).length);
  assert.ok(checkPluginView(v({ focus: 2 })).length);
  assert.ok(checkPluginView(v({ series: [{ label: "x", values: [1, -1] }] })).length);
});

test("同步完一个账号: 推 pdata_sync (coll trend)", () => {
  const frames: unknown[] = [];
  const core = { users: { ownerId: () => "u1" }, sockets: { clients: () => [] }, l2a: { publish: (_u: string, _e: string, d: unknown) => frames.push(d) } } as never;
  trendChanged(core, "u1");
  assert.deepEqual(frames.map((f) => (f as { coll: string }).coll), [TREND_COLL]);
});
