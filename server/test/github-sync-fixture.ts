import type { GithubStore } from "../src/github/store";

// 测试用: 12 个关注仓库, 每个 30 个开着的 PR, 30 个 Issue, 库里 30 条 CI (GitHub 每次给最近 10 条), GitHub 返回不变
export const FX_REPOS = 12;
const PER = 30;
const RUNS_SEEN = 10;
const T0 = Date.parse("2026-12-01T00:00:00Z");

const iso = (ms: number) => new Date(ms).toISOString();
const run = (repo: number, i: number) => ({ id: repo * 1000 + i, name: "ci", head_branch: "main", status: "completed", conclusion: "success", html_url: `r/${repo}/${i}`, updated_at: iso(T0 + i * 60_000) });

export function ghFixture() {
  const names = Array.from({ length: FX_REPOS }, (_, i) => `o/r${i}`);
  const now = T0 + 40 * 60_000;
  const fetch = async (input: string) => {
    const url = new URL(input);
    const m = /^\/repos\/o\/r(\d+)(\/.*)?$/.exec(url.pathname);
    if (!m) return Response.json({ data: {} });
    const n = Number(m[1]);
    const tail = m[2] ?? "";
    if (!tail) return Response.json({ full_name: `o/r${n}`, html_url: `https://github.com/o/r${n}`, stargazers_count: n, default_branch: "main" });
    if (tail === "/pulls") return Response.json(Array.from({ length: PER }, (_, i) => ({ number: i + 1, title: `PR ${i}`, user: { login: "u" }, html_url: `p/${i}`, draft: false, updated_at: iso(T0) })));
    if (tail === "/issues") return Response.json(Array.from({ length: PER }, (_, i) => ({ number: 100 + i, title: `Issue ${i}`, user: { login: "u" }, html_url: `i/${i}`, updated_at: iso(T0), labels: [] })));
    if (tail === "/actions/runs") return Response.json({ workflow_runs: Array.from({ length: RUNS_SEEN }, (_, i) => run(n, PER - 1 - i)) });
    return Response.json([]);
  };
  // 先放 20 条更早的 CI, 首次同步再补最近 10 条, 库里每仓库正好 30 条
  const seed = (store: GithubStore) => {
    names.forEach((_, n) => {
      for (let i = 0; i < PER - RUNS_SEEN; i++) {
        const r = run(n, i);
        store.putRun(`o/r${n}`, String(r.id), { workflow: r.name, branch: r.head_branch, status: "success", url: r.html_url, at: Date.parse(r.updated_at) });
      }
    });
  };
  return { names, now, fetch, seed, picks: { picks: names, hidden: [] } };
}
