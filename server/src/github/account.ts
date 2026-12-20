import { type GithubActivityItem, type GithubAuthHelp, type GithubAvailableRepo, type GithubQuotaResult, type GithubRunSample, type GithubTokenSource, type GithubUsageItem, GITHUB_QUOTA_SCOPES, githubAuthHelp, githubQuotaMonth, githubQuotaOf, githubTokenKind } from "@hx-aioa/protocol";
import { s } from "../adapters/types";
import { GITHUB_API, GITHUB_USER_AGENT } from "../constants";
import { activityOf } from "./activity";
import { obj } from "./map";
import { githubNet } from "./net";

const PER_PAGE = 100;
const MAX_REPO_PAGES = 3;

type GhRes = { status: number; etag: string | null; body: unknown };

const raw = (token: string, path: string, etag?: string) =>
  githubNet.fetch(GITHUB_API + path, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "User-Agent": GITHUB_USER_AGENT,
      "X-GitHub-Api-Version": "2022-11-28",
      ...(etag ? { "If-None-Match": etag } : {}),
    },
  });

async function gh(token: string, path: string, etag?: string): Promise<GhRes> {
  const res = await raw(token, path, etag);
  if (res.status === 304) return { status: 304, etag: etag ?? null, body: null };
  if (!res.ok) throw new Error(`GitHub ${res.status} ${path}`);
  return { status: res.status, etag: res.headers.get("ETag"), body: await res.json() };
}

export async function fetchLogin(token: string): Promise<string> {
  const login = s(obj((await gh(token, "/user")).body).login);
  if (!login) throw new Error("GitHub /user 没有返回 login");
  return login;
}

// token 能看到的全部仓库, 最近推送的在前; 最多 300 个
export async function fetchAvailable(token: string): Promise<Omit<GithubAvailableRepo, "tracked">[]> {
  const out: Omit<GithubAvailableRepo, "tracked">[] = [];
  for (let page = 1; page <= MAX_REPO_PAGES; page += 1) {
    const list = (await gh(token, `/user/repos?per_page=${PER_PAGE}&page=${page}&sort=pushed`)).body;
    if (!Array.isArray(list)) break;
    for (const raw of list) {
      const r = obj(raw);
      const repo = s(r.full_name);
      if (!repo) continue;
      const item: Omit<GithubAvailableRepo, "tracked"> = { repo, private: r.private === true, pushedAt: Date.parse(s(r.pushed_at)) || 0 };
      const d = s(r.description);
      if (d) item.description = d;
      out.push(item);
    }
    if (list.length < PER_PAGE) break;
  }
  return out;
}

// 用户事件流带 ETag: 没有新事件时 GitHub 回 304, 不计入速率限制
export async function fetchActivity(token: string, login: string, etag?: string): Promise<{ items: GithubActivityItem[]; etag?: string } | null> {
  const r = await gh(token, `/users/${encodeURIComponent(login)}/events?per_page=${PER_PAGE}`, etag);
  if (r.status === 304) return null;
  const items = (Array.isArray(r.body) ? r.body : []).map((e) => activityOf(obj(e))).filter((x): x is GithubActivityItem => x !== null);
  return r.etag ? { items, etag: r.etag } : { items };
}


// Actions 额度 (#766): 账单 1 次, 私有仓库 1 次, 关注仓库每个 1 次运行抽样 (最多 QUOTA_REPOS 个), 一次刷新约 23 个子请求
const QUOTA_REPOS = 20;
const SCOPE_HEADER = "x-oauth-scopes";
// 有 scopes 头的 (经典, OAuth) 缺什么直接读出来; 没有头的 (细粒度, App) 照文档要账号权限 Plan 只读 (#780)
const NEED_FINE = "Plan (只读)";
const WANT_SCOPES = [GITHUB_QUOTA_SCOPES.billing, GITHUB_QUOTA_SCOPES.privateRepos];
const MIN_MS = 60_000;
const FAILED = new Set(["failure", "timed_out", "startup_failure"]);

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

type Bill = { usage: GithubUsageItem[] | null; needScope: string | null; auth: GithubAuthHelp | null; billingError: string | null };

async function usageOf(token: string, login: string, now: number, source: GithubTokenSource): Promise<Bill> {
  const d = new Date(now);
  const res = await raw(token, `/users/${encodeURIComponent(login)}/settings/billing/usage?year=${d.getUTCFullYear()}&month=${d.getUTCMonth() + 1}`);
  if (res.ok) {
    const items = obj(await res.json()).usageItems;
    const usage = (Array.isArray(items) ? items : []).map((x) => {
      const o = obj(x);
      const repo = s(o.repositoryName);
      return { date: s(o.date), product: s(o.product), sku: s(o.sku), quantity: num(o.quantity), unitType: s(o.unitType), netAmount: num(o.netAmount), ...(repo ? { repositoryName: repo } : {}) };
    });
    return { usage, needScope: null, auth: null, billingError: null };
  }
  const header = res.headers.get(SCOPE_HEADER);
  const msg = s(obj(await res.json().catch(() => null)).message);
  const kind = githubTokenKind(token);
  if (res.status === 403 || res.status === 404) {
    if (header === null) return { usage: null, needScope: NEED_FINE, auth: githubAuthHelp(kind, source, []), billingError: null };
    const have = header.split(",").map((x) => x.trim());
    if (!have.includes(GITHUB_QUOTA_SCOPES.billing)) {
      const missing = WANT_SCOPES.filter((x) => !have.includes(x));
      return { usage: null, needScope: missing.join(", "), auth: githubAuthHelp(kind, source, missing), billingError: null };
    }
  }
  // 权限齐了还失败: 原样写 GitHub 的状态码与说明; 404 多半是账号还没用上新版账单平台 (这个接口只对它开放)
  const why = res.status === 404 ? ", 这个接口只对用上 GitHub 新版账单平台的账号开放" : "";
  return { usage: null, needScope: null, auth: null, billingError: `GitHub 账单接口 ${res.status}${msg ? `: ${msg}` : ""}${why}` };
}

async function sampleOf(token: string, repo: string, since: string): Promise<GithubRunSample> {
  try {
    const body = obj((await gh(token, `/repos/${repo}/actions/runs?per_page=${PER_PAGE}&exclude_pull_requests=true&created=${encodeURIComponent(`>=${since}`)}`)).body);
    const runs = (Array.isArray(body.workflow_runs) ? body.workflow_runs : []).map(obj);
    let wall = 0;
    let failed = 0;
    for (const r of runs) {
      const ms = Date.parse(s(r.updated_at)) - Date.parse(s(r.run_started_at));
      if (r.status === "completed" && ms > 0) wall += ms;
      if (FAILED.has(s(r.conclusion))) failed += 1;
    }
    const first = runs[0] ? obj(runs[0].repository) : {};
    return { repo, private: typeof first.private === "boolean" ? first.private : null, total: num(body.total_count), sampled: runs.length, failed, wallMin: wall / MIN_MS };
  } catch (e) {
    return { repo, private: null, total: 0, sampled: 0, failed: 0, wallMin: 0, error: e instanceof Error ? e.message : String(e) };
  }
}

async function privateRepos(token: string): Promise<string[] | null> {
  try {
    const list = (await gh(token, `/user/repos?per_page=${PER_PAGE}&visibility=private&affiliation=owner`)).body;
    return Array.isArray(list) ? list.map((r) => s(obj(r).full_name)).filter(Boolean) : null;
  } catch {
    return null;
  }
}

/** 本月 Actions 额度: 账单 (要 user 权限) 给全局与分仓库分钟, 运行抽样给次数, 失败与平均时长。 */
export async function fetchQuota(token: string, repos: string[], now: number, source: GithubTokenSource = "bound"): Promise<GithubQuotaResult> {
  const me = obj((await gh(token, "/user")).body);
  const login = s(me.login);
  if (!login) throw new Error("GitHub /user 没有返回 login");
  const since = new Date(githubQuotaMonth(now).from).toISOString().slice(0, 10);
  const [bill, priv, samples] = await Promise.all([usageOf(token, login, now, source), privateRepos(token), Promise.all(repos.slice(0, QUOTA_REPOS).map((r) => sampleOf(token, r, since)))]);
  return githubQuotaOf({ login, now, plan: s(obj(me.plan).name) || null, privateRepos: priv, samples, ...bill });
}
