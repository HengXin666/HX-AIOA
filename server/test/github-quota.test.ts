import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { githubQuotaLevel, githubQuotaMonth, githubQuotaOf, type GithubUsageItem } from "@hx-aioa/protocol";
import { fetchQuota } from "../src/github/account";

// #766: Actions 额度; 账单条目 + 运行抽样 → 全局与分仓库, 缺权限如实报
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const NOW = Date.UTC(2026, 11, 19, 8);
const use = (repo: string, quantity: number, sku = "Actions Linux", date = "2026-12-03T00:00:00Z"): GithubUsageItem => ({ date, product: "actions", sku, quantity, unitType: "Minutes", netAmount: 0, repositoryName: repo });
const base = { login: "HengXin666", now: NOW, plan: "free", privateRepos: ["HengXin666/secret"], samples: [], needScope: null, billingError: null };

test("本月按 UTC 自然月, 下个月 1 日 0 点重置", () => {
  const m = githubQuotaMonth(NOW);
  assert.equal(m.month, "2026-12");
  assert.equal(m.resetAt, Date.UTC(2027, 0, 1));
});

test("只有私有仓库计入额度, macOS 按 10 倍, Windows 按 2 倍; 公开仓库记在 free", () => {
  const q = githubQuotaOf({ ...base, usage: [use("HengXin666/secret", 100), use("HengXin666/secret", 10, "Actions macOS 3-core"), use("HengXin666/secret", 5, "Actions Windows", "2026-12-04T00:00:00Z"), use("HengXin666/HX-AIOA", 900)] });
  assert.equal(q.used, 210);
  assert.equal(q.free, 900);
  assert.equal(q.included, 2000);
  assert.equal(q.level, "ok");
  assert.deepEqual(q.days, [{ date: "2026-12-03", minutes: 200 }, { date: "2026-12-04", minutes: 10 }]);
  assert.deepEqual(q.repos.map((r) => [r.repo, r.minutes, r.private]), [["HengXin666/HX-AIOA", 900, false], ["HengXin666/secret", 210, true]]);
});

test("等级: 70% 警告, 90% 危险, 读不到账单是 unknown", () => {
  assert.equal(githubQuotaLevel(1399, 2000), "ok");
  assert.equal(githubQuotaLevel(1400, 2000), "warn");
  assert.equal(githubQuotaLevel(1800, 2000), "danger");
  assert.equal(githubQuotaLevel(null, 2000), "unknown");
  assert.equal(githubQuotaOf({ ...base, usage: [use("HengXin666/secret", 1900)] }).level, "danger");
});

test("别人名下的仓库标 mine=false; 没有账单时分钟是 null, 运行抽样照常", () => {
  const q = githubQuotaOf({ ...base, usage: null, needScope: "user", samples: [{ repo: "HengXin666/HX-UI", private: false, total: 42, sampled: 2, failed: 1, wallMin: 9 }, { repo: "other/x", private: true, total: 3, sampled: 3, failed: 0, wallMin: 3 }] });
  assert.equal(q.used, null);
  assert.equal(q.level, "unknown");
  assert.equal(q.needScope, "user");
  const ui = q.repos.find((r) => r.repo === "HengXin666/HX-UI")!;
  assert.deepEqual([ui.minutes, ui.runs, ui.failed, ui.avgMin, ui.mine], [null, 42, 1, 4.5, true]);
  assert.equal(q.repos.find((r) => r.repo === "other/x")!.mine, false);
});

type Reply = { status?: number; body?: unknown; scopes?: string | null };
function mockGithub(routes: [RegExp, Reply][]): string[] {
  const seen: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    seen.push(url);
    const hit = routes.find(([re]) => re.test(url))?.[1] ?? { status: 404, body: {} };
    const headers = new Headers({ "content-type": "application/json" });
    if (hit.scopes !== null) headers.set("x-oauth-scopes", hit.scopes ?? "repo, read:user");
    return new Response(JSON.stringify(hit.body ?? {}), { status: hit.status ?? 200, headers });
  }) as typeof fetch;
  return seen;
}

const RUNS = {
  total_count: 57,
  workflow_runs: [
    { status: "completed", conclusion: "success", run_started_at: "2026-12-18T00:00:00Z", updated_at: "2026-12-18T00:06:00Z", repository: { private: false } },
    { status: "completed", conclusion: "failure", run_started_at: "2026-12-18T01:00:00Z", updated_at: "2026-12-18T01:02:00Z", repository: { private: false } },
  ],
};

test("经典令牌缺 user: 报 needScope=user, 运行抽样照常; 只取本月的运行", async () => {
  const seen = mockGithub([
    [/\/user$/, { body: { login: "HengXin666", plan: { name: "free" } } }],
    [/billing\/usage/, { status: 404, body: { message: "Not Found" } }],
    [/\/user\/repos/, { body: [] }],
    [/actions\/runs/, { body: RUNS }],
  ]);
  const q = await fetchQuota("t", ["HengXin666/HX-AIOA"], NOW);
  assert.equal(q.needScope, "user");
  assert.equal(q.used, null);
  assert.deepEqual([q.repos[0]!.runs, q.repos[0]!.failed, q.repos[0]!.avgMin], [57, 1, 4]);
  assert.ok(seen.some((u) => u.includes("year=2026&month=12")));
  assert.ok(seen.some((u) => u.includes(encodeURIComponent(">=2026-12-01"))));
});

test("细粒度令牌 (没有 scopes 头) 缺权限时报 Plan 只读; 有账单时给全局分钟", async () => {
  mockGithub([
    [/\/user$/, { body: { login: "HengXin666", plan: { name: "pro" } } }],
    [/billing\/usage/, { status: 403, body: {}, scopes: null }],
  ]);
  assert.equal((await fetchQuota("t", [], NOW)).needScope, "Plan (只读)");
  mockGithub([
    [/\/user$/, { body: { login: "HengXin666", plan: { name: "pro" } } }],
    [/billing\/usage/, { body: { usageItems: [{ date: "2026-12-02T00:00:00Z", product: "actions", sku: "Actions Linux", quantity: 120, unitType: "Minutes", netAmount: 0, repositoryName: "HengXin666/secret" }] } }],
    [/\/user\/repos/, { body: [{ full_name: "HengXin666/secret" }] }],
  ]);
  const q = await fetchQuota("t", [], NOW);
  assert.deepEqual([q.used, q.included, q.level, q.needScope], [120, 3000, "ok", null]);
});

test("令牌按前缀认种类 (#780): gho_ 不说成经典令牌, 指引带直达链接, 部署令牌先说来源", async () => {
  const bill = (scopes: string | null) => mockGithub([
    [/\/user$/, { body: { login: "HengXin666" } }],
    [/billing\/usage/, { status: 403, body: { message: "Resource not accessible" }, scopes }],
  ]);
  bill("repo, gist, read:org, workflow");
  const o = (await fetchQuota("gho_abc", [], NOW)).auth!;
  assert.equal(o.kind, "oauth");
  assert.ok(o.title.startsWith("OAuth 令牌") && !o.title.includes("经典"));
  assert.ok(o.steps[0]!.includes("gh auth refresh -h github.com -s user"));
  bill("read:user");
  const c = await fetchQuota("ghp_abc", [], NOW, "deploy");
  assert.equal(c.needScope, "user, repo");
  assert.equal(c.auth!.kind, "classic");
  assert.ok(c.auth!.steps[0]!.includes("GITHUB_TOKEN"));
  assert.ok(c.auth!.links.some((l) => l.url === "https://github.com/settings/tokens"));
  bill(null);
  const f = (await fetchQuota("github_pat_abc", [], NOW)).auth!;
  assert.equal(f.kind, "fine");
  assert.ok(f.steps.some((x) => x.includes("Plan: Read-only")));
  assert.ok(f.links.some((l) => l.url === "https://github.com/settings/personal-access-tokens"));
});

test("权限齐了还读不到账单: 原样报 GitHub 的状态码与说明, 不给授权指引", async () => {
  mockGithub([
    [/\/user$/, { body: { login: "HengXin666" } }],
    [/billing\/usage/, { status: 404, body: { message: "Not Found" }, scopes: "repo, user" }],
  ]);
  const q = await fetchQuota("ghp_abc", [], NOW);
  assert.equal(q.auth, null);
  assert.ok(q.billingError!.startsWith("GitHub 账单接口 404: Not Found"));
});
