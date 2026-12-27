import assert from "node:assert/strict";
import { test } from "node:test";
import { GITHUB_TREND_STALE_MS, githubSyncTime, githubTrendSync, githubTrendSyncLabel } from "@hx-aioa/protocol";
import { GithubService } from "../src/github/service";
import { type TrendState, TrendStore, trendStep } from "../src/github/trend";
import { type TrendVars, replyOf } from "../src/github/trend-fetch";
import { memKv } from "./github-kv";
import { memSql } from "./sql";

// #2074: GraphQL 部分出错时拿到的字段照写, 没拿到的部分按部分记下并随走势给出, 游标不动; 协议给两端共用的新鲜度
const NOW = Date.parse("2026-12-27T09:00:00Z");
const TZ = "Asia/Shanghai";
const KV_TREND = "githubTrend";
const HOUR = 3600_000;
const at = (h: number) => new Date(NOW - h * HOUR).toISOString();

const item = (id: string, created: string, extra: Record<string, unknown> = {}) => ({ id, number: 1, url: `u/${id}`, createdAt: created, updatedAt: created, closedAt: null, repository: { nameWithOwner: "a/b" }, comments: { totalCount: 0 }, ...extra });

const VIEWER = {
  contributionsCollection: {
    commitContributionsByRepository: [{ repository: { nameWithOwner: "a/b" }, contributions: { nodes: [{ occurredAt: `${at(30).slice(0, 10)}T08:00:00Z`, commitCount: 7 }] } }],
    pullRequestReviewContributions: { nodes: [] },
  },
  back: { issueContributions: null, pullRequestContributions: { pageInfo: { endCursor: "P9", hasNextPage: false }, nodes: [] } },
  created: { nodes: [{ nameWithOwner: "me/new2", url: "w", description: "", isPrivate: false, isFork: false, createdAt: at(5), parent: null }] },
  starredRepositories: null,
  recent: { pageInfo: { startCursor: "C1", hasPreviousPage: true }, nodes: [{ id: "IC1", createdAt: at(3), url: "c", pullRequest: null, repository: { nameWithOwner: "a/b" } }] },
  myIssues: { nodes: [item("I_1", at(4))] },
  myPrs: { nodes: [item("PR_1", at(6), { mergedAt: null })] },
};
const ERRORS = [
  { message: "Something went wrong while executing your query.", path: ["viewer", "starredRepositories"] },
  { message: "timeout", path: ["viewer", "back", "issueContributions"] },
];

test("走势部分失败: 拿到的照写, star 不被当成取消删掉, 没拿到的部分记进状态并随走势给出, 它的游标不动", async () => {
  const kv = memKv();
  const sql = memSql();
  const store = new TrendStore(kv.storage, sql);
  // 上一轮好好拉到过的 star
  await store.put([{ k: "star:x/y", kind: "star", ts: NOW - 50 * HOUR, body: { repo: "x/y", url: "s", d: "", s: 1 } }], true, NOW - 50 * HOUR);
  const st: TrendState = { at: NOW - 4 * HOUR, cmtDone: true, ia: "I1", iDone: false, pDone: false, v: 1 };
  const asked: TrendVars[] = [];
  await trendStep(store, "t", st, NOW, 4, async (_t, v) => (asked.push(v), { data: { viewer: VIEWER }, errors: ERRORS }));
  assert.equal(asked.length, 1, "有部分失败就不再往下翻");
  const rows = await store.since(0);
  const kinds = (k: string) => rows.filter((r) => r.kind === k).map((r) => r.k).sort();
  assert.deepEqual(kinds("commit").length, 1, "提交照写");
  assert.deepEqual(kinds("repo"), ["new:me/new2"]);
  assert.deepEqual(kinds("issue"), ["I_1"]);
  assert.deepEqual(kinds("cmt"), ["IC1"]);
  assert.deepEqual(kinds("star"), ["star:x/y"], "star 这部分没拿到: 旧的不删");
  assert.deepEqual([st.ia, st.iDone], ["I1", false], "Issue 回补失败: 游标不动");
  assert.deepEqual([st.pa, st.pDone], ["P9", true], "PR 回补拿到了: 照常前进");
  assert.equal(st.at, NOW, "syncedAt 是这次 (部分成功) 拉取的时刻");
  assert.deepEqual(st.errs?.map((e) => e.part).sort(), ["issues", "starred"]);
  // 走势接口给出 errors, 其余字段与语义不变
  await kv.storage.put(KV_TREND, st);
  const svc = new GithubService({} as never, sql, kv.storage, { sources: () => [] } as never).of("");
  const { body, tag } = await svc.trend(TZ, NOW);
  assert.equal(body.syncedAt, NOW);
  assert.deepEqual(body.errors?.map((e) => e.part).sort(), ["issues", "starred"]);
  assert.equal(body.errors?.find((e) => e.part === "starred")?.message, ERRORS[0]!.message);
  assert.deepEqual(body.starred.map((f) => f.repo), ["x/y"]);
  assert.equal(body.backfill.done, false);
  // 下一轮全拿到: errors 清掉, ETag 跟着变
  await trendStep(store, "t", st, NOW + HOUR, 1, async () => ({ data: { viewer: { ...VIEWER, starredRepositories: { edges: [] }, back: { issueContributions: { pageInfo: { endCursor: "I2", hasNextPage: false }, nodes: [] } } } } }));
  assert.equal(st.errs, undefined);
  assert.deepEqual([st.ia, st.iDone], ["I2", true]);
  await kv.storage.put(KV_TREND, st);
  const again = await svc.trend(TZ, NOW + HOUR);
  assert.equal(again.body.errors, undefined);
  assert.notEqual(again.tag, tag);
});

test("走势回应: 没有 data 才整批抛; 认不出 path 的错误算这一页要的全部; 直接给 data 当没有错误", () => {
  const full: TrendVars = { from: "a", to: "b", full: true, older: false, back: false, bi: false, bp: false };
  assert.throws(() => replyOf({ data: null, errors: [{ message: "Bad credentials" }] }, full), /Bad credentials/);
  assert.throws(() => replyOf({ data: { viewer: null }, errors: [{ message: "x" }] }, full), /x/);
  const older: TrendVars = { ...full, full: false, older: true, back: true, bi: false, bp: true };
  assert.deepEqual(replyOf({ data: { viewer: {} }, errors: [{ message: "?" }] }, older).errors.map((e) => e.part), ["comments", "prs"]);
  assert.deepEqual(replyOf({ data: { viewer: {} }, errors: [{ message: "m", path: ["viewer", "contributionsCollection", "pullRequestReviewContributions"] }] }, full).errors, [{ part: "reviews", message: "m" }]);
  assert.deepEqual(replyOf({ viewer: { created: { nodes: [] } } }, full).errors, []);
});

test("整轮失败: 照旧不前进 syncedAt, 各部分记成失败 (只在变了时写一次), 走势给出 errors", async () => {
  const kv = memKv();
  const sql = memSql();
  const svc = new GithubService({ TOKEN_SECRET: "s", GITHUB_TOKEN: "tok" } as never, sql, kv.storage, { sources: () => [] } as never, () => "");
  const prev = { at: NOW - 5 * HOUR, cmtDone: true, iDone: true, pDone: true };
  await kv.storage.put(KV_TREND, prev);
  const realFetch = globalThis.fetch;
  let puts = 0;
  const put = kv.storage.put.bind(kv.storage);
  kv.storage.put = ((k: unknown, v?: unknown) => (k === KV_TREND && puts++, put(k as never, v as never))) as typeof kv.storage.put;
  globalThis.fetch = (async () => Response.json({ data: null, errors: [{ message: "API rate limit exceeded" }] })) as typeof fetch;
  try {
    const a = svc.of("");
    const r1 = await a.snapTrend(undefined, NOW);
    const r2 = await a.snapTrend(undefined, NOW + HOUR / 2);
    assert.equal(r1?.ok, false);
    assert.match(r1?.error ?? "", /rate limit/);
    assert.ok(r2 && !r2.ok, "没成功就每轮再试");
    assert.equal(puts, 1, "错误没变不重写");
    const { body } = await a.trend(TZ, NOW);
    assert.equal(body.syncedAt, prev.at);
    assert.equal(body.errors?.length, 7);
    assert.equal(githubTrendSyncLabel(githubTrendSync(body, NOW)), `同步失败 · 上次成功 ${githubSyncTime(prev.at)}`);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("协议 githubTrendSync: none / ok / stale / partial (partial 压过 stale), 标签", () => {
  assert.deepEqual(githubTrendSync({}, NOW), { state: "none", failed: [] });
  assert.equal(githubTrendSync({ syncedAt: NOW - GITHUB_TREND_STALE_MS }, NOW).state, "ok");
  const stale = githubTrendSync({ syncedAt: NOW - 5 * HOUR - 60_000 }, NOW);
  assert.deepEqual(stale, { state: "stale", at: NOW - 5 * HOUR - 60_000, behindHours: 5, failed: [] });
  const partial = githubTrendSync({ syncedAt: NOW - 5 * HOUR, errors: [{ part: "comments", message: "x" }, { part: "comments", message: "y" }, { part: "prs", message: "z" }] }, NOW);
  assert.deepEqual([partial.state, partial.failed], ["partial", ["comments", "prs"]]);
  const t = Date.parse("2026-12-27T09:34:00Z");
  assert.equal(githubSyncTime(t, 480), "12-27 17:34");
  const fmt = (ts: number) => githubSyncTime(ts, 480);
  assert.equal(githubTrendSyncLabel(githubTrendSync({ syncedAt: t }, t + HOUR), fmt), "同步于 12-27 17:34");
  assert.equal(githubTrendSyncLabel(githubTrendSync({ syncedAt: t }, t + 3 * HOUR), fmt), "停在 12-27 17:34 · 落后 3 小时");
  assert.equal(githubTrendSyncLabel(githubTrendSync({ syncedAt: t, errors: [{ part: "comments", message: "x" }] }, t), fmt), "同步失败 (评论) · 上次成功 12-27 17:34");
  assert.equal(githubTrendSyncLabel(githubTrendSync({}, t)), "还没同步过");
});

test("断档补齐: 离上次超过 6 小时或旧状态, Issue / PR / 评论从最新重翻到上次之前一天, 翻完清掉 backTo; 首次与连续的不重翻", async () => {
  const { TREND_STATE_V, needsRefill } = await import("../src/github/trend");
  const done = { cmtDone: true, iDone: true, pDone: true };
  assert.equal(needsRefill({ cmtDone: false }, NOW), false, "从没拉过: 走首次回补");
  assert.equal(needsRefill({ ...done, at: NOW - HOUR, v: TREND_STATE_V }, NOW), false, "连续拉: 不重翻");
  assert.equal(needsRefill({ ...done, at: NOW - HOUR }, NOW), true, "修好前的旧状态补一次");
  assert.equal(needsRefill({ ...done, at: NOW - 7 * HOUR, v: TREND_STATE_V }, NOW), true, "断了 7 小时");
  const store = new TrendStore(memKv().storage, memSql());
  const last = NOW - 50 * HOUR;
  const st: TrendState = { ...done, at: last, v: TREND_STATE_V, ia: "old", pa: "old", before: "old" };
  const asked: TrendVars[] = [];
  const page = (oldest: number) => ({
    ...VIEWER,
    back: {
      issueContributions: { pageInfo: { endCursor: "I2", hasNextPage: true }, nodes: [{ occurredAt: new Date(oldest).toISOString(), issue: item("I_gap", new Date(oldest).toISOString()) }] },
      pullRequestContributions: { pageInfo: { endCursor: "P2", hasNextPage: true }, nodes: [{ occurredAt: new Date(oldest).toISOString(), pullRequest: item("PR_gap", new Date(oldest).toISOString(), { mergedAt: null }) }] },
    },
    recent: { pageInfo: { startCursor: "C2", hasPreviousPage: true }, nodes: [{ id: "IC_gap", createdAt: new Date(oldest).toISOString(), url: "c", pullRequest: null, repository: { nameWithOwner: "a/b" } }] },
    older: { pageInfo: { startCursor: "C3", hasPreviousPage: true }, nodes: [{ id: "IC_old", createdAt: new Date(oldest).toISOString(), url: "c", pullRequest: null, repository: { nameWithOwner: "a/b" } }] },
  });
  // 第一页还在断档里, 第二页翻过了上次之前一天
  await trendStep(store, "t", st, NOW, 4, async (_t, v) => (asked.push(v), { data: { viewer: page(asked.length === 1 ? NOW - 20 * HOUR : last - 30 * HOUR) } }));
  assert.equal(asked[0].ia, undefined, "Issue 从最新一页重翻, 不接旧游标");
  assert.equal(asked[0].bi && asked[0].bp, true);
  assert.equal(asked[1].older, true, "评论往前翻");
  assert.equal(asked.length, 2, "翻过上次之前一天就停");
  assert.deepEqual([st.iDone, st.pDone, st.cmtDone, st.backTo], [true, true, true, undefined]);
  const ids = (await store.since(0)).map((r) => r.k);
  assert.ok(ids.includes("I_gap") && ids.includes("PR_gap") && ids.includes("IC_gap"), "断档里的 Issue / PR / 评论补进来了");
});
