import type { GithubRun, GithubSyncResult } from "@hx-aioa/protocol";
import { s } from "../adapters/types";
import {
  GITHUB_ADAPTER,
  GITHUB_API,
  GITHUB_PAGE_SIZE,
  GITHUB_SYNC_MAX_REPOS,
  GITHUB_SYNC_RUNS,
  GITHUB_USER_AGENT,
} from "../constants";
import type { Registry } from "../registry";
import { type ForkInfo, type Obj, forkOf, issueOf, num, obj, prOf, repoOfSubject, runOf } from "./map";
import { type GithubStore, type RepoMeta, emptyMeta, repoKey } from "./store";
import type { HookFresh } from "./hook-fresh";
import { githubNet } from "./net";

// 仓库来源 = 所有 type=github 数据源的 subject + 收到过 webhook 的仓库, 按小写去重
export type Picks = { picks: string[]; hidden: string[] };

// 加上手动勾选的, 减去手动取消的; 数据源是主人配的, 只算进主人的 (子号传 null, #200)
export async function trackedRepos(store: GithubStore, registry: Registry | null, choice: Picks = { picks: [], hidden: [] }): Promise<string[]> {
  const out = new Map<string, string>();
  for (const r of choice.picks) out.set(repoKey(r), r);
  for (const m of await store.repoIndex()) out.set(repoKey(m.repo), m.repo);
  for (const src of registry?.sources() ?? []) {
    if (src.type !== GITHUB_ADAPTER) continue;
    const repo = repoOfSubject(src.subject);
    if (repo && !out.has(repoKey(repo))) out.set(repoKey(repo), repo);
  }
  for (const r of choice.hidden) if (!choice.picks.some((p) => repoKey(p) === repoKey(r))) out.delete(repoKey(r));
  return [...out.values()];
}

async function get(token: string, path: string): Promise<unknown> {
  const res = await githubNet.fetch(GITHUB_API + path, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "User-Agent": GITHUB_USER_AGENT,
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
  if (!res.ok) throw new Error(`GitHub ${res.status} ${path}`);
  return res.json();
}

const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);

/** 以 GitHub 为准覆盖 fork 标识: 自建的删掉字段, 不留旧值。 */
export function setFork(meta: RepoMeta, f: ForkInfo): void {
  delete meta.fork;
  delete meta.parent;
  Object.assign(meta, f);
}

const META_TOUCH_MS = 6 * 3_600_000;

async function syncRepo(store: GithubStore, token: string, repo: string, now: number): Promise<void> {
  const base = `/repos/${repo}`;
  const [info, pulls, issues, runs] = await Promise.all([
    get(token, base),
    get(token, `${base}/pulls?state=open&per_page=${GITHUB_PAGE_SIZE}`),
    get(token, `${base}/issues?state=open&per_page=${GITHUB_PAGE_SIZE}`),
    get(token, `${base}/actions/runs?per_page=${GITHUB_SYNC_RUNS}`),
  ]);
  const r = obj(info);
  const full = s(r.full_name) || repo;
  const old = store.meta(full);
  const meta = old ? { ...old } : emptyMeta(full, now);
  meta.repo = full;
  meta.url = s(r.html_url) || meta.url;
  meta.stars = num(r.stargazers_count) ?? meta.stars;
  const d = s(r.description);
  if (d) meta.description = d;
  else delete meta.description;
  const branch = s(r.default_branch);
  if (branch) meta.defaultBranch = branch;
  setFork(meta, forkOf(r));
  // /issues 接口会混入 PR, 带 pull_request 字段的要排除
  const realIssues = list(issues).filter((i) => i.pull_request === undefined).map((i) => issueOf(i, now));
  store.replacePrs(full, list(pulls).map((p) => prOf(p, now)));
  store.replaceIssues(full, realIssues);
  store.replaceRuns(full, list(obj(runs).workflow_runs).flatMap((run) => (s(run.id) ? [[s(run.id), runOf(run, now)] as [string, GithubRun]] : [])));
  meta.openIssues = realIssues.length;
  // 只有同步时间变了就不写 (#169): 每 30 分钟每个仓库省一行; 同步时间最多晚 META_TOUCH_MS 才更新, 轮转顺序照样对
  const same = old && JSON.stringify({ ...meta, updatedAt: 0 }) === JSON.stringify({ ...old, updatedAt: 0 });
  if (same && now - old.updatedAt < META_TOUCH_MS) return;
  meta.updatedAt = now;
  store.saveMeta(meta);
}

// 免费计划每次调用最多 50 个子请求, 每个仓库 4 个, 所以单次最多同步 GITHUB_SYNC_MAX_REPOS 个; 多个账号平分时 max 更小
export async function syncGithub(store: GithubStore, registry: Registry | null, token: string, choice: Picks, now = Date.now(), max = GITHUB_SYNC_MAX_REPOS, fresh?: HookFresh): Promise<GithubSyncResult> {
  // 超过单次上限时先同步最久没更新的, 几轮 cron 后全部覆盖; 同步时间取目录里的, 不逐个读仓库行
  const at = new Map((await store.repoIndex()).map((e) => [repoKey(e.repo), e.at]));
  const stale = (r: string) => at.get(repoKey(r)) ?? 0;
  const tracked = await trackedRepos(store, registry, choice);
  // webhook 健康的仓库这轮跳过 (#1190), 每 8 小时仍全量一次
  const skip = fresh ? await Promise.all(tracked.map((r) => fresh.skip(r, now))) : [];
  const repos = tracked.filter((_, i) => !skip[i]).sort((a, b) => stale(a) - stale(b)).slice(0, max);
  const errors: string[] = [];
  let done = 0;
  // 目录一轮只写一次 (#1388)
  await store.batch(async () => {
    for (const repo of repos) {
      try {
        await syncRepo(store, token, repo, now);
        done += 1;
      } catch (e) {
        errors.push(`${repo}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  });
  await fresh?.synced(repos.filter((r) => !errors.some((e) => e.startsWith(`${r}:`))), now);
  const out: GithubSyncResult = { ok: errors.length === 0, repos: done };
  if (errors.length) out.error = errors.join("; ");
  return out;
}
