import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { GITHUB_KEEP } from "../src/constants";
import { applyGithubEvent } from "../src/github/apply";
import { GithubStore, githubSchema } from "../src/github/store";
import { syncGithub, trackedRepos } from "../src/github/sync";
import { meteredKv, meteredSql } from "./metered";
import { FX_REPOS, ghFixture } from "./github-sync-fixture";

// 定时同步不整表读 gh_repo, PR / Issue 每表一条语句读回比对, CI 一条语句读这批 rid
// 改前在同一夹具上量过: 一轮 (GitHub 返回不变) 读 1,606 行, 899 条语句, 其中 gh_repo 46 行 (整表 12 + 排序时逐个读)
const BEFORE_ROWS = 1606;
// 改后每个仓库: 仓库行 1 + PR 30 + Issue 30 + 这批 CI 10
const PER_REPO = 1 + 30 + 30 + 10;
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

async function warmed() {
  const m = meteredSql();
  const kv = meteredKv();
  const fx = ghFixture();
  githubSchema(m.sql);
  const store = new GithubStore(m.sql, kv.storage);
  fx.seed(store);
  globalThis.fetch = fx.fetch as typeof fetch;
  await syncGithub(store, null, "t", fx.picks, fx.now, FX_REPOS);
  return { m, kv, fx, store };
}

const repoReads = (m: ReturnType<typeof meteredSql>) => m.statements(/FROM gh_repo\b/);

test("仓库同步: GitHub 返回不变时一轮读行数从 1,606 降到 ≤ 12 × 71 = 852, 0 写, 不整表读 gh_repo", async () => {
  const { m, kv, fx, store } = await warmed();
  m.reset();
  kv.reset();
  const r = await syncGithub(store, null, "t", fx.picks, fx.now + 60_000, FX_REPOS);
  assert.equal(r.repos, FX_REPOS);
  const rows = m.rowsRead();
  assert.ok(rows <= FX_REPOS * PER_REPO, `读了 ${rows} 行`);
  assert.equal(m.rowsWritten(), 0);
  assert.equal(m.statements(/^DELETE/).length, 0, "没插新 CI 不跑截断");
  for (const s of repoReads(m)) assert.match(s.q, /WHERE k = \?/, s.q);
  assert.equal(kv.writes(), 0, "目录没变不写");
  // 新 DO 实例: 多读一行目录, 仍不整表读
  m.reset();
  kv.reset();
  const cold = new GithubStore(m.sql, kv.storage);
  await syncGithub(cold, null, "t", fx.picks, fx.now + 120_000, FX_REPOS);
  for (const s of repoReads(m)) assert.match(s.q, /WHERE k = \?/, s.q);
  assert.ok(m.rowsRead() <= FX_REPOS * PER_REPO);
  assert.equal(kv.readKeys(/^githubRepoIdx$/), 1);
  console.log(`仓库同步每轮读: 改前 ${BEFORE_ROWS} 行, 改后 ${rows} 行 (冷启动 ${m.rowsRead()} 行 + 1 行 KV)`);
});

test("关注仓库目录: 没有时从 gh_repo 建一次, 之后不再整表读; webhook 新仓库进目录", async () => {
  const { m, kv, fx } = await warmed();
  kv.map.delete("githubRepoIdx");
  m.reset();
  const a = new GithubStore(m.sql, kv.storage);
  assert.equal((await trackedRepos(a, null)).length, FX_REPOS);
  assert.equal(repoReads(m).filter((s) => !/WHERE k = \?/.test(s.q)).length, 1, "整表只读这一次");
  m.reset();
  const b = new GithubStore(m.sql, kv.storage);
  assert.deepEqual(await trackedRepos(b, null), fx.names.slice().sort());
  assert.equal(repoReads(m).length, 0);
  applyGithubEvent(b, "star", { action: "created", repository: { full_name: "N/new", stargazers_count: 1 } });
  assert.ok((await trackedRepos(b, null)).includes("N/new"));
  assert.ok((await trackedRepos(new GithubStore(m.sql, kv.storage), null)).includes("N/new"), "新仓库落进目录");
  b.clear();
  assert.deepEqual(await trackedRepos(b, null), []);
});

test("CI: 插新 run 超过上限才截断, 内容变了只改不截; webhook 单条照常", async () => {
  const { m, store } = await warmed();
  const run = (at: number) => ({ workflow: "ci", branch: "main", status: "success" as const, url: "x", at });
  m.reset();
  store.replaceRuns("o/r0", [["0", run(1)]]);
  assert.equal(m.statements(/^DELETE/).length, 0, "已有的 rid 改内容不截断");
  store.putRun("o/r0", "new", run(Date.parse("2027-01-01")));
  assert.equal(m.statements(/^DELETE/).length, 0, "超上限不到 10 条先不截 (#1388)");
  assert.equal(store.runs("o/r0").length, GITHUB_KEEP, "页面仍只给最近 30 条");
  assert.equal(store.runs("o/r0")[0]?.at, Date.parse("2027-01-01"));
  for (let i = 1; i <= 10; i++) store.putRun("o/r0", `new${i}`, run(Date.parse("2027-01-01") + i));
  assert.equal(m.statements(/^DELETE/).length, 1, "攒满一批截一次");
  assert.equal(m.base.exec("SELECT COUNT(*) AS n FROM gh_run WHERE k = ?", "o/r0").one().n, GITHUB_KEEP);
});
