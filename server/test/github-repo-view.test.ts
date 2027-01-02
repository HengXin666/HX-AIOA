import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { CLIENT_CAPS, SLOTS, SLOT_CTX_REPO, missingCaps, slotCtx, type PluginManifest, type GithubTrendPoint, type GithubTrendResult, type PluginView } from "@hx-aioa/protocol";
import manifest from "../../plugins/hengxin666.github/plugin.json";
import { REPO_VIEW, renderRepoTrend } from "../src/github/trend-view";
import type { GithubService } from "../src/github/service";
import { expectView } from "./expect-view";

// #1291 (H9): 单仓库页走势由服务端出, 挂 repo.detail (ctx repo); 两端仓库页不再手写。样例 JSON 给 Web ?pvmock&ghr 与安卓 PluginViewGhRepoTest 截图
const FX_URL = new URL("../../protocol/fixtures/plugin-view/github-repo.json", import.meta.url);
const ZERO: Omit<GithubTrendPoint, "label"> = { commits: 0, prOpened: 0, prMerged: 0, prClosed: 0, issueOpened: 0, issueClosed: 0, issueDropped: 0, prComments: 0, issueComments: 0, reviews: 0 };
const COMMITS = [1, 0, 0, 4, 2, 0, 3, 0, 5, 2, 0, 1, 6, 2];
const day = (i: number) => `2026-12-${String(11 + i).padStart(2, "0")}`;
const days = COMMITS.map((c, i) => ({ ...ZERO, label: day(i), commits: c, prMerged: i % 4 === 0 ? 1 : 0, prOpened: i === 6 ? 1 : 0, issueClosed: i === 12 ? 1 : 0, issueOpened: i === 3 ? 1 : 0, prComments: i % 5 === 0 ? 1 : 0 }));
const weeks = [4, 9, 0, 7, 12, 6, 3, 10, 8, 5, 11, 9].map((c, i) => ({ ...ZERO, label: `2026-${i < 3 ? "10" : i < 7 ? "11" : "12"}-${String(1 + ((i * 7) % 28)).padStart(2, "0")}`, commits: c }));
const DATA: GithubTrendResult = { login: "HengXin666", days: { points: days, received: 2 }, weeks: { points: weeks, received: 3 }, created: [], starred: [], backfill: { done: true } };
const REPO = "HengXin666/HX-AIOA";

/** 只记 trend 收到的参数; 单仓库只读这个账号库里这个仓库的行 (GithubAcct.trend 带 repo)。 */
function fakeSvc(body: GithubTrendResult) {
  const calls: { uid: string; tz: string; repo?: string }[] = [];
  const svc = { of: (uid: string) => ({ trend: async (tz: string, _now: number, repo?: string) => (calls.push({ uid, tz, repo }), { body, tag: "t" }) }) } as unknown as GithubService;
  return { svc, calls };
}

test("仓库页: 带 ctx repo 只取这个仓库的走势, 画法同每日动态, 数据变了重取", async () => {
  const { svc, calls } = fakeSvc(DATA);
  const v = await renderRepoTrend(svc, "u1", "Asia/Shanghai", REPO);
  expectView(v, { slot: "repo.detail" });
  assert.deepEqual(calls, [{ uid: "u1", tz: "Asia/Shanghai", repo: REPO }]);
  assert.deepEqual(v.refresh, { data: true });
  assert.deepEqual(v.nodes.map((n) => n.t), ["metric", "stats", "tabs"]);
  const tabs = v.nodes[2]!;
  assert.ok(tabs.t === "tabs");
  // #1300: 14 天 / 12 周 切换补回; 每页末尾一段收起的 "详细", 柱 (右轴) + 提交线 (左轴)
  assert.deepEqual(tabs.items.map((p) => p.title), ["14 天", "12 周"]);
  const d14 = tabs.items[0]!.nodes;
  assert.deepEqual(d14.map((n) => (n.t === "bars" ? n.title : n.t)), ["提交", "PR", "Issue", "评论", "section"]);
  const detail = d14.at(-1)!;
  assert.ok(detail.t === "section" && detail.fold && detail.title === "详细");
  const combo = detail.nodes[0]!;
  assert.ok(combo.t === "bars" && combo.line);
  assert.deepEqual(combo.line.values, COMMITS);
  assert.deepEqual(combo.series.map((x) => x.label), ["PR", "Issue", "评论"]);
  const w12 = tabs.items[1]!.nodes;
  assert.ok(w12[0]!.t === "bars" && w12[0]!.labels.length === 12 && w12.at(-1)!.t === "section");
});

test("柱状图叠线 (#1300): line 与 labels 一样长才过校验", async () => {
  const { checkPluginView } = await import("@hx-aioa/protocol");
  const ok = { v: 1 as const, nodes: [{ t: "bars" as const, labels: ["a", "b"], series: [{ label: "PR", values: [1, 2] }], line: { label: "提交", values: [3, 4] } }] };
  assert.deepEqual(checkPluginView(ok), []);
  assert.notDeepEqual(checkPluginView({ ...ok, nodes: [{ ...ok.nodes[0]!, line: { label: "提交", values: [3] } }] }), []);
});

test("没带 repo 不取数, 这个仓库没动静写原因; 样例 JSON 与单测同出", async () => {
  const none = fakeSvc(DATA);
  const bare = await renderRepoTrend(none.svc, "u1", "UTC", "");
  expectView(bare, { slot: "repo.detail" });
  assert.equal(none.calls.length, 0);
  assert.equal(bare.nodes[0]!.t, "empty");
  const quiet = await renderRepoTrend(fakeSvc({ ...DATA, days: { points: days.map((p) => ({ ...ZERO, label: p.label })), received: 0 }, weeks: { points: [], received: 0 } }).svc, "u1", "UTC", REPO);
  expectView(quiet, { slot: "repo.detail" });
  assert.match(quiet.nodes[0]!.t === "empty" ? quiet.nodes[0]!.text : "", /还没有提交/);
  const data = await renderRepoTrend(fakeSvc(DATA).svc, "u1", "UTC", REPO);
  const fx = { _: "#1291 单仓库走势界面样例 (server/test/github-repo-view.test.ts 出的真界面, GH_FX=1 重新生成); Web ?pvmock&ghr 与安卓 PluginViewGhRepoTest 截图用", data, quiet };
  if (process.env.GH_FX) writeFileSync(FX_URL, `${JSON.stringify(fx, null, 1)}\n`);
  const saved = JSON.parse(readFileSync(FX_URL, "utf8")) as Record<string, PluginView>;
  assert.deepEqual(saved.data, fx.data);
  assert.deepEqual(saved.quiet, fx.quiet);
});

test("插槽 repo.detail: 只收 ctx repo, 两端登记了构建号; 清单把单仓库走势挂在这里, 两端最低构建号都不缺能力", () => {
  assert.deepEqual(slotCtx("repo.detail", { [SLOT_CTX_REPO]: REPO, host: "x" }), { repo: REPO });
  assert.equal(SLOTS["repo.detail"].frame, "block");
  assert.ok(CLIENT_CAPS.web.slots["repo.detail"]! > 0 && CLIENT_CAPS.android.slots["repo.detail"]! > 0);
  const m = manifest.contributes.mounts.find((x) => x.slot === "repo.detail");
  assert.equal(m?.view, REPO_VIEW);
  assert.ok(manifest.contributes.views.some((x) => x.id === REPO_VIEW));
  // 手写页退役后 (#1361) 安卓也按插槽算, 清单 engines.android 跟着插槽升; Web 与服务端同一次部署, 清单 engines.web 跟着插槽升
  const pm = manifest as unknown as PluginManifest;
  assert.deepEqual(missingCaps(pm, "android", Number(manifest.engines.android.slice(2))), []);
  assert.deepEqual(missingCaps(pm, "web", Number(manifest.engines.web.slice(2))), []);
  assert.ok(Number(manifest.engines.web.slice(2)) >= CLIENT_CAPS.web.slots["repo.detail"]!);
});
