import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { CLIENT_CAPS, GITHUB_TODAY_MOUNT, NATIVE_FROZEN, SLOTS, githubAuthHelp, githubQuotaOf, missingCaps, type GithubActivityResult, type GithubAvailableResult, type GithubReposResult, type GithubRepoSummary, type PluginManifest, type PluginView } from "@hx-aioa/protocol";
import manifest from "../../plugins/hengxin666.github/plugin.json";
import { PICK_VIEW, pickView, track } from "../src/github/pick-view";
import { QUOTA_ROWS, QUOTA_VIEW, quotaView, resetIn } from "../src/github/quota-view";
import { PICK_HREF, PICK_MOUNT, REPOS_MAX, REPOS_VIEW, REPO_HREF, reposView } from "../src/github/repos-view";
import type { GithubService } from "../src/github/service";
import { TODAY_ROWS, TODAY_VIEW, clockOf, todayStart, todayView, zoneMinutes } from "../src/github/today-view";
import { expectView } from "./expect-view";

// #1361: GitHub 页最后一块手写区 (仓库列表 + CI, Actions 额度, 选择仓库, 铃铛总览卡) 改由服务端出; 样例 JSON 给 Web ?mock=github-page 与安卓 PluginViewGhPageTest 截图
const FX_URL = new URL("../../protocol/fixtures/plugin-view/github-page.json", import.meta.url);
const NOW = Date.UTC(2026, 11, 24, 8);
const TZ = "Asia/Shanghai";
const MIN = 60_000;
const HOUR = 60 * MIN;
const GH = "HengXin666";
const repo = (name: string, more: Partial<GithubRepoSummary> = {}): GithubRepoSummary => ({ repo: `${GH}/${name}`, url: `https://github.com/${GH}/${name}`, stars: 0, openPrs: 0, openIssues: 0, ...more });
const ci = (status: "success" | "failure" | "running", at: number, workflow = "CI") => ({ status, workflow, branch: "main", url: `https://github.com/${GH}/x/actions/runs/1`, at });
const REPOS: GithubReposResult = {
  synced: true,
  repos: [
    repo("HX-AIOA", { stars: 42, openPrs: 3, openIssues: 9, description: "消息总线 + Agent 的个人 App", lastPush: { at: NOW - 20 * MIN, by: GH, branch: "main", commits: 3 }, ci: ci("failure", NOW - 15 * MIN, "安卓构建") }),
    repo("HX-UI", { stars: 18, openPrs: 1, lastPush: { at: NOW - 3 * HOUR, by: GH, branch: "main", commits: 1 }, ci: ci("success", NOW - 3 * HOUR) }),
    repo("HX-Home", { openIssues: 2, lastPush: { at: NOW - 26 * HOUR, by: GH, branch: "main", commits: 2 }, ci: ci("running", NOW - 2 * MIN) }),
    repo("t3code", { fork: true, parent: "pingdotgg/t3code", lastPush: { at: NOW - 9 * 24 * HOUR, by: GH, branch: "dev", commits: 1 } }),
  ],
};
const usage = (repoName: string, quantity: number, day: number) => ({ date: `2026-12-${String(day).padStart(2, "0")}T00:00:00Z`, product: "actions", sku: "Actions Linux", quantity, unitType: "Minutes", netAmount: 0, repositoryName: repoName });
const QUOTA = githubQuotaOf({
  login: GH,
  now: NOW,
  plan: "free",
  usage: [usage(`${GH}/hx-notes`, 420, 3), usage(`${GH}/hx-notes`, 260, 9), usage(`${GH}/HX-CF-Drive`, 610, 15), usage(`${GH}/HX-AIOA`, 900, 20)],
  privateRepos: [`${GH}/hx-notes`, `${GH}/HX-CF-Drive`],
  samples: [
    { repo: `${GH}/HX-AIOA`, private: false, total: 1284, sampled: 100, failed: 9, wallMin: 712 },
    { repo: `${GH}/hx-notes`, private: true, total: 211, sampled: 100, failed: 3, wallMin: 386 },
    { repo: "lolioa/HX-UI", private: false, total: 64, sampled: 64, failed: 1, wallMin: 210 },
  ],
  needScope: null,
  billingError: null,
});
const NO_BILL = githubQuotaOf({ login: GH, now: NOW, plan: null, usage: null, privateRepos: null, samples: [], needScope: "user", auth: githubAuthHelp("fine", "bound", []), billingError: null });
const AVAILABLE: GithubAvailableResult = {
  login: GH,
  repos: [
    { repo: `${GH}/HX-AIOA`, private: false, description: "消息总线 + Agent 的个人 App", pushedAt: NOW - 20 * MIN, tracked: true },
    { repo: `${GH}/hx-notes`, private: true, pushedAt: NOW - 2 * HOUR, tracked: false },
    { repo: `${GH}/HX-UI`, private: false, description: "界面组件库", pushedAt: NOW - 3 * HOUR, tracked: true },
  ],
};
const item = (id: string, ago: number, kind: "push" | "pr" | "issue", name: string, title: string) => ({ id, ts: NOW - ago, kind, repo: `${GH}/${name}`, title, url: `https://github.com/${GH}/${name}` });
const ACT: GithubActivityResult = {
  login: GH,
  since: NOW - 8 * HOUR,
  until: NOW,
  items: [item("a1", 20 * MIN, "push", "HX-AIOA", "推送 3 个提交到 main"), item("a2", 90 * MIN, "pr", "HX-UI", "PR #88 已合并"), item("a3", 2 * HOUR, "issue", "HX-AIOA", "Issue #1361 打开"), ...Array.from({ length: 4 }, (_, i) => item(`b${i}`, (3 + i) * HOUR, "push", "HX-Home", `推送 ${i + 1} 个提交到 main`))],
  stats: { pushes: 5, commits: 11, prs: 1, issues: 1, comments: 0, repos: 3 },
};
const rowsOf = (v: PluginView) => v.nodes.flatMap((n) => (n.t === "list" ? n.rows : n.t === "section" ? n.nodes.flatMap((x) => (x.t === "list" ? x.rows : [])) : []));

test("仓库列表: 四格汇总, 按最近推送排, CI 结果上色; 行点开有站内仓库详情与 GitHub 链接; 下面是立即同步与选择仓库", () => {
  const v = reposView(REPOS, true);
  expectView(v, { slot: "res.detail" });
  assert.deepEqual(v.refresh, { data: true });
  const stats = v.nodes[0]!;
  assert.ok(stats.t === "stats");
  assert.deepEqual(stats.items.map((c) => [c.label, c.value]), [["仓库", "4"], ["开放 PR", "4"], ["开放 Issue", "11"], ["CI 失败", "1"]]);
  const rows = rowsOf(v);
  assert.deepEqual(rows.map((r) => r.title), ["HX-AIOA", "HX-UI", "HX-Home", "t3code"]);
  assert.equal(rows[0]!.subtitle, "CI 失败 · 安卓构建 · main");
  assert.deepEqual([rows[0]!.value, rows[0]!.tone], ["CI 失败", "danger"]);
  assert.equal(rows[3]!.subtitle, "fork 自 pingdotgg/t3code");
  assert.equal(rows[3]!.value, undefined);
  assert.equal(rows[0]!.links![0]!.url, `${REPO_HREF}${encodeURIComponent(`${GH}/HX-AIOA`)}`);
  assert.ok(v.nodes.some((n) => n.t === "actions" && n.items[0]!.call === "sync"));
  assert.ok(v.nodes.some((n) => n.t === "link" && n.url === PICK_HREF));
});

test("仓库列表: 没回填过给提示条; 仓库超过上限截断并说明; 没仓库时按有没有令牌给空态, 仍能去选择仓库", () => {
  const many = { synced: false, repos: Array.from({ length: REPOS_MAX + 3 }, (_, i) => repo(`r${i}`, { lastPush: { at: NOW - i * MIN, by: GH, branch: "main", commits: 1 } })) };
  const v = reposView(many, true);
  expectView(v, { slot: "res.detail" });
  assert.ok(v.nodes.some((n) => n.t === "banner" && n.tone === "warning"));
  assert.equal(rowsOf(v).length, REPOS_MAX);
  assert.ok(v.nodes.some((n) => n.t === "banner" && n.text.includes("另有 3 个")));
  const none = reposView({ synced: false, repos: [] }, false);
  expectView(none, { slot: "res.detail" });
  assert.ok(none.nodes[0]!.t === "empty" && none.nodes[0]!.text.includes("授权"));
  assert.ok(none.nodes[1]!.t === "link" && none.nodes[1]!.url === PICK_HREF);
  assert.ok(reposView({ synced: true, repos: [] }, true).nodes[0]!.t === "empty");
});

test("Actions 额度: 百分比 / 分钟 / 剩余 / 距重置一排, 按天柱状图, 分仓库收进折叠段, 右下刷新; 没令牌一句空态", () => {
  const v = quotaView(QUOTA, NOW);
  expectView(v, { slot: "res.detail" });
  const stats = v.nodes[0]!;
  assert.ok(stats.t === "stats");
  assert.deepEqual(stats.items.map((c) => c.value), ["64.5%", "1290 / 2000", "710", resetIn(QUOTA.resetAt, NOW)]);
  assert.equal(resetIn(Date.UTC(2027, 0, 1), NOW), "7 天 16 小时");
  assert.ok(v.nodes.some((n) => n.t === "bars" && n.labels.length === QUOTA.days.length));
  const sec = v.nodes.find((n) => n.t === "section");
  assert.ok(sec?.t === "section" && sec.fold);
  const rows = rowsOf(v);
  assert.ok(rows.length <= QUOTA_ROWS);
  assert.ok(rows.find((r) => r.id === "lolioa/HX-UI")?.badges?.[0]?.text === "不计入你的额度");
  assert.ok(v.nodes.some((n) => n.t === "actions" && n.items[0]!.call === "quota.fresh"));
  const empty = quotaView(null, NOW);
  expectView(empty, { slot: "res.detail" });
  assert.equal(empty.nodes[0]!.t, "empty");
});

test("Actions 额度: 读不到账单时给授权指引 (步骤与直达链接), 百分比写 ?", () => {
  const v = quotaView(NO_BILL, NOW);
  expectView(v, { slot: "res.detail" });
  const s = v.nodes[0]!;
  assert.ok(s.t === "stats" && s.items[0]!.value === "?");
  const banner = v.nodes.find((n) => n.t === "banner");
  assert.ok(banner?.t === "banner" && banner.title === NO_BILL.auth!.title && banner.text.startsWith("1. "));
  assert.equal(v.nodes.filter((n) => n.t === "link").length, NO_BILL.auth!.links.length);
});

test("选择仓库: 每个仓库一行开关, 已关注的开着; 拨开关改关注列表 (加或去掉一个), 没令牌与读不到各一句空态", async () => {
  const v = pickView(AVAILABLE);
  expectView(v, { slot: "app.page" });
  const rows = rowsOf(v);
  assert.deepEqual(rows.map((r) => [r.id, r.toggle?.on]), [[`${GH}/HX-AIOA`, true], [`${GH}/hx-notes`, false], [`${GH}/HX-UI`, true]]);
  assert.deepEqual(rows[1]!.toggle!.action.args, { repo: `${GH}/hx-notes`, on: true });
  assert.equal(rows[1]!.badges?.[0]?.text, "私有");
  expectView(pickView(null), { slot: "app.page" });
  expectView(pickView({ login: GH, repos: [] }), { slot: "app.page" });
  let saved: string[] = [];
  const svc = { of: () => ({ repos: async () => REPOS, setTracked: async (r: string[]) => ((saved = r), REPOS) }) } as unknown as GithubService;
  assert.match(await track(svc, "u1", { repo: `${GH}/hx-notes`, on: true }), /已关注/);
  assert.deepEqual(saved, [...REPOS.repos.map((r) => r.repo), `${GH}/hx-notes`]);
  await track(svc, "u1", { repo: `${GH}/hx-ui`, on: false });
  assert.deepEqual(saved, REPOS.repos.map((r) => r.repo).filter((r) => r !== `${GH}/HX-UI`));
  await assert.rejects(track(svc, "u1", { repo: "不是仓库" }), /owner\/name/);
});

test("今天: 提交 / 推送 / 开放 PR / 最新 CI 一排, 今天的动态至多 5 行; 主人时区的今天零点", () => {
  const v = todayView(ACT, REPOS, TZ);
  expectView(v, { slot: "overview.card" });
  assert.equal(v.title, `今天, @${GH}`);
  const s = v.nodes[0]!;
  assert.ok(s.t === "stats");
  assert.deepEqual(s.items.map((c) => [c.label, c.value, c.tone]), [["今天提交", "11", "primary"], ["推送", "5", undefined], ["开放 PR", "4", undefined], ["最新 CI", "运行中", "primary"]]);
  assert.equal(rowsOf(v).length, TODAY_ROWS);
  assert.equal(rowsOf(v)[0]!.title, "推送 3 个提交到 main");
  // 行尾是主人时区的 时:分 (没有值的行两端会画成 "-")
  assert.deepEqual(rowsOf(v).map((r) => r.value), rowsOf(v).map((r) => clockOf(TZ, r.time!.at)));
  assert.match(rowsOf(v)[0]!.value!, /^\d{2}:\d{2}$/);
  const quiet = todayView({ ...ACT, items: [] }, REPOS, TZ);
  expectView(quiet, { slot: "overview.card" });
  assert.ok(quiet.nodes[1]!.t === "empty");
  expectView(todayView({ ...ACT, items: [] }, { synced: false, repos: [] }, TZ), { slot: "overview.card" });
  assert.equal(zoneMinutes("Asia/Shanghai", NOW), 480);
  assert.equal(todayStart("Asia/Shanghai", NOW), Date.UTC(2026, 11, 23, 16));
  assert.equal(todayStart("UTC", NOW), Date.UTC(2026, 11, 24));
});

test("清单: 新界面挂 res.detail / app.page / overview.card, 铃铛用的挂载 id 与协议一致; 安卓 GitHub 手写页恢复原版 (#1776): 能力表手写登记与手写卡片回来, 安卓最低构建号回到 201", () => {
  const mounts = manifest.contributes.mounts;
  const at = (id: string) => mounts.find((m) => m.id === id);
  assert.deepEqual([at(`hengxin666.github.repos`)?.view, at(`hengxin666.github.repos`)?.slot], [REPOS_VIEW, "res.detail"]);
  assert.deepEqual([at(`hengxin666.github.quota`)?.view, at(`hengxin666.github.quota`)?.slot], [QUOTA_VIEW, "res.detail"]);
  assert.deepEqual([at(PICK_MOUNT)?.view, at(PICK_MOUNT)?.slot], [PICK_VIEW, "app.page"]);
  assert.deepEqual([at(GITHUB_TODAY_MOUNT)?.view, at(GITHUB_TODAY_MOUNT)?.slot], [TODAY_VIEW, "overview.card"]);
  for (const slot of ["res.detail", "overview.card"] as const) assert.ok(mounts.filter((m) => m.slot === slot).length <= SLOTS[slot].limit);
  assert.deepEqual(manifest.contributes.widgets, [{ id: "hengxin666.github.card", title: "GitHub 卡", clients: ["android"] }], "安卓铃铛与 GitHub 页是手写卡片 (#1776)");
  assert.deepEqual(CLIENT_CAPS.android.native, { "hengxin666.github": 121 });
  assert.deepEqual(NATIVE_FROZEN.android, ["hengxin666.github"]);
  const pm = manifest as unknown as PluginManifest;
  const need = (k: "android" | "web") => Math.max(...mounts.filter((m) => !("host" in m)).map((m) => (CLIENT_CAPS[k].slots as Record<string, number>)[m.slot] ?? 0));
  assert.equal(manifest.engines.android, ">=201");
  assert.deepEqual(missingCaps(pm, "android", 201), [], "安卓手写版顶着插槽");
  assert.deepEqual(missingCaps(pm, "web", need("web")), []);
  assert.ok(missingCaps(pm, "android", 120).length > 0, "手写版之前的安卓不支持");
});

test("样例 JSON 与单测同出 (GH_FX=1 重新生成)", () => {
  const fx = {
    _: "#1361 GitHub 页插件界面样例 (server/test/github-page-view.test.ts 出的真界面, GH_FX=1 重新生成); Web ?mock=github-page 与安卓 PluginViewGhPageTest 截图用",
    repos: reposView(REPOS, true),
    quota: quotaView(QUOTA, NOW),
    pick: pickView(AVAILABLE),
    today: todayView(ACT, REPOS, TZ),
  };
  if (process.env.GH_FX) writeFileSync(FX_URL, `${JSON.stringify(fx, null, 1)}\n`);
  const saved = JSON.parse(readFileSync(FX_URL, "utf8")) as Record<string, unknown>;
  for (const k of ["repos", "quota", "pick", "today"] as const) assert.deepEqual(saved[k], JSON.parse(JSON.stringify(fx[k])));
});
