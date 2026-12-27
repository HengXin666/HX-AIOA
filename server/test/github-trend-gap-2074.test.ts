import assert from "node:assert/strict";
import { test } from "node:test";
import { TREND_REPAIR_MS, type TrendState, TrendStore, trendDone, trendPending, trendStep } from "../src/github/trend";
import type { TrendVars } from "../src/github/trend-fetch";
import { memKv } from "./github-kv";
import { memSql } from "./sql";

// #2074 后续: Hub 走势停更两天后恢复, 最近更新列表只给前 50 个, 停更期间开的 Issue / PR 与评论永远补不回来 (12-26 一格全 0)。
// 历史补完后每次拉取都从贡献集合与评论的最新一页往前翻到上次拉取前 1 小时; 旧状态第一次往前补 TREND_REPAIR_MS。
const NOW = Date.parse("2026-12-27T12:00:00Z");
const HOUR = 3600_000;
const iso = (ms: number) => new Date(ms).toISOString();
const issue = (id: string, t: number) => ({ occurredAt: iso(t), issue: { id, number: 1, url: `u/${id}`, createdAt: iso(t), updatedAt: iso(t), closedAt: null, repository: { nameWithOwner: "a/b" }, comments: { totalCount: 0 }, stateReason: null } });
const cmt = (id: string, t: number) => ({ id, createdAt: iso(t), url: `c/${id}`, pullRequest: null, repository: { nameWithOwner: "a/b" } });
const prsEnd = { pageInfo: { hasNextPage: false }, nodes: [] };

test("缺口回补: 旧状态停更两天后, 往前翻到 3 天前, 补上停更期间开的 Issue 与评论; 翻完收起 gap, 页面一直算补完", async () => {
  const store = new TrendStore(memKv().storage, memSql());
  // 历史早补完, 上次拉取在两天半前 (Hub 停更)
  const st: TrendState = { at: NOW - 60 * HOUR, cmtDone: true, iDone: true, pDone: true, ia: "OLD", pa: "OLD", before: "OLD" };
  const asked: TrendVars[] = [];
  const pages = [
    // 第一页: 最新的贡献与评论, 都还在停更期间之内, 还有下一页
    { viewer: { back: { issueContributions: { pageInfo: { endCursor: "I1", hasNextPage: true }, nodes: [issue("I_new", NOW - 2 * HOUR), issue("I_26", NOW - 30 * HOUR)] }, pullRequestContributions: prsEnd }, recent: { pageInfo: { startCursor: "C1", hasPreviousPage: true }, nodes: [cmt("IC_26", NOW - 30 * HOUR)] } } },
    // 第二页: 翻过 3 天前就停
    { viewer: { back: { issueContributions: { pageInfo: { endCursor: "I2", hasNextPage: true }, nodes: [issue("I_25", NOW - 50 * HOUR), issue("I_old", NOW - TREND_REPAIR_MS - HOUR)] } }, older: { pageInfo: { startCursor: "C2", hasPreviousPage: true }, nodes: [cmt("IC_25", NOW - 50 * HOUR), cmt("IC_old", NOW - TREND_REPAIR_MS - HOUR)] } } },
  ];
  await trendStep(store, "t", st, NOW, 1, async (_t, v) => (asked.push(v), pages[asked.length - 1]!));
  // 只给 1 页: 第一页从最新起 (旧游标作废), 还没翻完
  assert.deepEqual([asked[0]?.bi, asked[0]?.bp, asked[0]?.ia, asked[0]?.pa], [true, true, undefined, undefined]);
  assert.equal(st.gap, NOW - TREND_REPAIR_MS, "旧状态第一次往前补 3 天");
  assert.equal(st.gf, 1);
  assert.equal(trendPending(st), true, "没翻完: 下一轮定时同步接着拉");
  assert.equal(trendDone(st), true, "页面照旧算补完, 不提示 正在补更早的");
  await trendStep(store, "t", st, NOW + 30 * 60_000, 4, async (_t, v) => (asked.push(v), asked.length === 2 ? pages[0]! : pages[1]!));
  assert.deepEqual([asked[2]?.ia, asked[2]?.before, asked[2]?.full], ["I1", "C1", false], "接着上一页往前翻");
  assert.equal(asked.length, 3, "翻过 gap 就停");
  assert.equal(st.gap, undefined);
  assert.equal(trendPending(st), false);
  const ids = (await store.since(0)).map((r) => r.k).sort();
  for (const k of ["IC_25", "IC_26", "I_25", "I_26", "I_new"]) assert.ok(ids.includes(k), `停更期间的 ${k} 补上了`);
});

test("缺口回补: 开过回补的状态只往前翻到上次拉取前 1 小时, 第一页就到 gap 时只要一页", async () => {
  const store = new TrendStore(memKv().storage, memSql());
  const st: TrendState = { at: NOW - 3 * HOUR, cmtDone: true, iDone: true, pDone: true, gf: 1 };
  const asked: TrendVars[] = [];
  const page = { viewer: { back: { issueContributions: { pageInfo: { endCursor: "I1", hasNextPage: true }, nodes: [issue("I_a", NOW - HOUR), issue("I_b", NOW - 5 * HOUR)] }, pullRequestContributions: prsEnd }, recent: { pageInfo: { startCursor: "C1", hasPreviousPage: true }, nodes: [cmt("IC_a", NOW - 5 * HOUR)] } } };
  await trendStep(store, "t", st, NOW, 4, async (_t, v) => (asked.push(v), page));
  assert.equal(asked.length, 1);
  assert.equal(st.gap, undefined, "第一页最老的早于 gap (上次拉取前 1 小时): 一页收起");
  assert.equal(trendPending(st), false);
});
