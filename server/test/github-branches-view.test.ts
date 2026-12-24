import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import type { GithubBranchesResult, PluginView } from "@hx-aioa/protocol";
import { FOOTPRINT_VIEW } from "../src/github/footprint-view";
import { PICK_VIEW } from "../src/github/pick-view";
import { QUOTA_VIEW } from "../src/github/quota-view";
import { REPOS_VIEW } from "../src/github/repos-view";
import { TODAY_VIEW } from "../src/github/today-view";
import { githubPlugin } from "../src/github/plugin";
import { DAILY_VIEW, REPO_VIEW } from "../src/github/trend-view";
import { BRANCHES_COLL, BRANCHES_VIEW, branchesChanged, branchesView } from "../src/github/view";
import { expectView } from "./expect-view";

// #1248 (H9 第二块): 未合入分支由服务端出, 挂 overview.card; 两端不再手写。样例 JSON 给 Web ?pvmock&ghb 与安卓 PluginViewGhBranchesTest 截图
const FX_URL = new URL("../../protocol/fixtures/plugin-view/github-branches.json", import.meta.url);
const NOW = Date.UTC(2026, 11, 24, 8, 0);
const DAY = 86_400_000;
const br = (name: string, days: number, ahead: number, behind: number, extra: object = {}) => ({ name, at: NOW - days * DAY, ahead, behind, url: `https://github.com/HengXin666/HX-AIOA/tree/${name}`, ...extra });
const DATA: GithubBranchesResult = {
  at: NOW,
  days: 30,
  repos: [
    {
      repo: "HengXin666/HX-AIOA",
      url: "https://github.com/HengXin666/HX-AIOA",
      defaultBranch: "main",
      branches: [
        br("hxoa/agent-95-817c2105-i1248", 0.1, 3, 0, { pr: { number: 1249, url: "https://github.com/HengXin666/HX-AIOA/pull/1249", draft: false } }),
        br("feat/todo-kanban-sdk", 2, 7, 4, { ci: "failure", pr: { number: 1230, url: "https://github.com/HengXin666/HX-AIOA/pull/1230", draft: true } }),
        br("fix/push-registry", 9, 2, 11),
      ],
    },
    { repo: "HengXin666/hxoa", url: "https://github.com/HengXin666/hxoa", defaultBranch: "main", branches: [br("wip/shot-themes", 5, 1, 2), br("old/ssh-pool", 22, 4, 60)] },
    { repo: "HengXin666/HX-UI-KT", url: "https://github.com/HengXin666/HX-UI-KT", defaultBranch: "main", branches: [br("notify-draft", 26, 6, 9)] },
  ],
};

test("清单: 今天 (#1361), 未合入分支与每日柱状图挂 overview.card, 单仓库走势挂 repo.detail (#1291), 额度, 仓库 (#1361) 与足迹 (#1196) 挂 res.detail, 选择仓库挂 app.page, 代码登记了同名 view", () => {
  const m = JSON.parse(readFileSync(new URL("../../plugins/hengxin666.github/plugin.json", import.meta.url), "utf8"));
  const mounts = (m.contributes.mounts as { slot: string; view?: string }[]).filter((x) => x.view);
  assert.deepEqual(mounts.map((x) => [x.slot, x.view]), [["overview.card", TODAY_VIEW], ["overview.card", BRANCHES_VIEW], ["overview.card", DAILY_VIEW], ["repo.detail", REPO_VIEW], ["res.detail", QUOTA_VIEW], ["res.detail", REPOS_VIEW], ["res.detail", FOOTPRINT_VIEW], ["app.page", PICK_VIEW]]);
  assert.deepEqual(Object.keys(githubPlugin.views ?? {}).sort(), mounts.map((x) => x.view!).sort());
});

test("有分支: 三段新鲜度与 CI 失败计数, 最近 5 条按时间, CI 失败标红; 数据变了重取, 不定时拉", () => {
  const v = branchesView(DATA, NOW);
  expectView(v, { slot: "overview.card" });
  assert.deepEqual(v.refresh, { data: true });
  const stats = v.nodes.find((n) => n.t === "stats");
  assert.deepEqual(stats?.t === "stats" && stats.items.map((c) => [c.label, c.value]), [["3 天内", "2"], ["两周内", "2"], ["更早", "2"], ["CI 失败", "1"]]);
  const list = v.nodes.find((n) => n.t === "list");
  assert.ok(list?.t === "list");
  assert.deepEqual(list.rows.map((r) => r.title), ["hxoa/agent-95-817c2105-i1248", "feat/todo-kanban-sdk", "wip/shot-themes", "fix/push-registry", "old/ssh-pool"]);
  assert.equal(list.rows[1]!.tone, "danger");
  assert.deepEqual(list.rows[1]!.links?.map((l) => l.label), ["在 GitHub 打开", "PR #1230 (草稿)"]);
  assert.equal(list.rows[0]!.value, "+3 -0");
});

test("没分支, 没令牌, 有仓库没取到: 各写原因", () => {
  const none = branchesView({ at: NOW, days: 30, repos: [{ repo: "a/b", url: "u", defaultBranch: "main", branches: [] }] }, NOW);
  expectView(none, { slot: "overview.card" });
  assert.equal(none.nodes[0]!.t, "empty");
  const off = branchesView(null, NOW);
  expectView(off, { slot: "overview.card" });
  assert.match(off.nodes[0]!.t === "empty" ? off.nodes[0]!.text : "", /授权/);
  const bad = branchesView({ ...DATA, repos: [...DATA.repos, { repo: "a/gone", url: "u", defaultBranch: "main", branches: [], error: "仓库不存在" }] }, NOW);
  expectView(bad, { slot: "overview.card" });
  assert.equal(bad.nodes[0]!.t, "banner");
  const fx = { _: "#1248 未合入分支界面样例 (server/test/github-branches-view.test.ts 出的真界面, GH_FX=1 重新生成); Web ?pvmock&ghb 与安卓 PluginViewGhBranchesTest 截图用", data: branchesView(DATA, NOW), none, off };
  if (process.env.GH_FX) writeFileSync(FX_URL, `${JSON.stringify(fx, null, 1)}\n`);
  const saved = JSON.parse(readFileSync(FX_URL, "utf8")) as Record<string, PluginView>;
  assert.deepEqual(saved.data, fx.data);
});

test("webhook 改了分支: 丢缓存并给收到的账号推 pdata_sync; 别的事件不推", () => {
  const frames: unknown[] = [];
  const dropped: string[] = [];
  const core = { users: { ownerId: () => "u1" }, sockets: { clients: () => [] }, l2a: { publish: (_u: string, _e: string, d: unknown) => frames.push(d) } } as never;
  const svc = { of: (uid: string) => ({ dropBranches: () => dropped.push(uid) }) } as never;
  branchesChanged(core, svc, "issues", ["u1"]);
  assert.equal(frames.length, 0);
  branchesChanged(core, svc, "push", ["u1", "u2"]);
  assert.deepEqual(dropped, ["u1", "u2"]);
  assert.deepEqual(frames.map((f) => (f as { coll: string }).coll), [BRANCHES_COLL, BRANCHES_COLL]);
});
