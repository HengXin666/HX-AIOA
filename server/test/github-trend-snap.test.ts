import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { KV_GITHUB_TREND_IDX } from "../src/constants";
import { TREND_SNAP_MS } from "../src/github/acct";
import { dateIn } from "../src/github/heatmap";
import { GithubService } from "../src/github/service";
import { type TrendState, TrendStore, footprintOf, trendOf, trendSince } from "../src/github/trend";
import { TREND_CHUNK_BYTES } from "../src/github/trend-store";
import type { TrendRow } from "../src/github/trend-fetch";
import { hasTable } from "../src/schema";
import { meteredKv, meteredSql } from "./metered";
import { FX_TREND_ROWS, trendFixture, trendPage } from "./github-trend-fixture";

// 走势回应: 回补与评论都到底 (#2074 后续的缺口回补一页就收)
const TREND_END = { data: { viewer: { back: { issueContributions: { pageInfo: { hasNextPage: false }, nodes: [] }, pullRequestContributions: { pageInfo: { hasNextPage: false }, nodes: [] } }, recent: { pageInfo: { hasPreviousPage: false }, nodes: [] } } } };

// 走势搬进按周分块的 KV 快照: 改前每次唤醒 since() 读 ~4,100 行 gh_trend, 每 30 分钟同步一次读 ~380 行; 改后见下面各条
const NOW = Date.now();
const TZ = "Asia/Shanghai";
const SNAP = /^githubTrend(Idx|W|Kept)/;
const OWNER = "u_owner";
const KV_TREND = "githubTrend";
const DAY = 24 * 3600_000;
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

type Raw = { k: string; kind: TrendRow["kind"]; ts: number; body: string };
const parse = (rows: Raw[]): TrendRow[] => rows.map((r) => ({ k: r.k, kind: r.kind, ts: r.ts, body: JSON.parse(r.body) }));

/** 旧部署的样子: gh_trend 表 (含两个索引) 里放着 5,000 行。 */
function legacy() {
  const m = meteredSql();
  const kv = meteredKv();
  m.base.exec("CREATE TABLE gh_trend (k TEXT PRIMARY KEY, kind TEXT NOT NULL, ts INTEGER NOT NULL, body TEXT NOT NULL)");
  m.base.exec("CREATE INDEX gh_trend_ts ON gh_trend (ts)");
  m.base.exec("CREATE INDEX gh_trend_kept ON gh_trend (kind, ts) WHERE kind IN ('repo', 'star')");
  const all = trendFixture(NOW);
  for (const r of all) m.base.exec("INSERT INTO gh_trend (k, kind, ts, body) VALUES (?, ?, ?, ?)", r.k, r.kind, r.ts, JSON.stringify(r.body));
  return { m, kv, all };
}

const svcOf = (m: ReturnType<typeof meteredSql>, kv: ReturnType<typeof meteredKv>) => new GithubService({ TOKEN_SECRET: "s" } as never, m.sql, kv.storage, { sources: () => [] } as never, () => OWNER);

test("走势迁移: 旧表整表读一次写成快照后删表, 之后不再碰 SQL; 算出的走势与旧 SQL 存储一字不差", async () => {
  const { m, kv, all } = legacy();
  const since = trendSince(NOW);
  // 旧存储的读法原样跑一遍, 当作期望值
  const oldRows = parse(m.base.exec<Raw>("SELECT k, kind, ts, body FROM gh_trend WHERE ts >= ?", since).toArray());
  const oldFoot = (kind: string) => parse(m.base.exec<Raw>("SELECT k, kind, ts, body FROM gh_trend WHERE kind IN ('repo', 'star') AND kind = ? ORDER BY ts DESC LIMIT 20", kind).toArray());
  const want = trendOf(oldRows, dateIn(NOW, TZ), (ts) => dateIn(ts, TZ));
  const wantCreated = oldFoot("repo").map(footprintOf);
  const wantStarred = oldFoot("star").map(footprintOf);
  await kv.storage.put(KV_TREND, { at: NOW, cmtDone: true, iDone: true, pDone: true } satisfies TrendState);
  m.reset();
  kv.reset();
  const got = (await svcOf(m, kv).of(OWNER).trend(TZ, NOW)).body;
  assert.equal(m.statements(/FROM gh_trend/).length, 1, "旧表只读一次");
  assert.equal(m.rowsRead(/FROM gh_trend/), FX_TREND_ROWS + 40);
  assert.equal(m.statements(/^DROP TABLE IF EXISTS gh_trend$/).length, 1);
  assert.equal(hasTable(m.base, "gh_trend"), false, "表连同索引删掉");
  assert.equal(m.statements(/CREATE TABLE IF NOT EXISTS gh_trend\b/).length, 0, "不再建表");
  const idx = kv.map.get(KV_GITHUB_TREND_IDX) as string[];
  assert.equal(kv.putKeys(SNAP), idx.length + 1, "每块一行 + 目录");
  assert.ok(idx.length >= 15 && idx.length <= 18, `块数 ${idx.length}`);
  for (const k of idx) assert.ok(new TextEncoder().encode(kv.map.get(k) as string).length < TREND_CHUNK_BYTES, `${k} 不超过 100 KiB`);
  assert.deepEqual(got.days, want.days);
  assert.deepEqual(got.weeks, want.weeks);
  assert.deepEqual(got.created, wantCreated);
  assert.deepEqual(got.starred, wantStarred);
  assert.ok(want.weeks.points.some((p) => p.commits > 0 && p.prMerged > 0 && p.issueComments > 0), "期望值不是空的");
  // 冷启动 (新 DO 实例): 只读目录加各块, 0 行 SQL
  m.reset();
  kv.reset();
  const again = (await svcOf(m, kv).of(OWNER).trend(TZ, NOW)).body;
  assert.deepEqual(again.weeks, want.weeks);
  assert.equal(m.rowsRead(), 0, "冷启动不读 SQL");
  assert.equal(m.statements(/gh_trend/).length, 0);
  assert.ok(kv.readKeys(SNAP) <= idx.length + 1, `快照读 ${kv.readKeys(SNAP)} 行`);
  console.log(`走势冷读: 改前 SQL ${oldRows.length + wantCreated.length + wantStarred.length} 行, 改后 KV ${kv.readKeys(SNAP)} 行 (${idx.length} 块 + 目录)`);
});

test("走势快照: 到点同步改了几行只重写变了的块, 不碰 SQL; 内容没变 0 写", async () => {
  const { m, kv, all } = legacy();
  await new TrendStore(kv.storage, m.sql).since(0);
  m.reset();
  kv.reset();
  const s = new TrendStore(kv.storage, m.sql);
  const wrote = await s.put(trendPage(all, 3), true, NOW + TREND_SNAP_MS);
  assert.equal(m.log.length, 0, "0 条 SQL");
  // 改的 3 行都在最近一周: 1 块; 加上同步状态那一行, 一轮到点同步 ≤ 3 行
  assert.equal(wrote, 1);
  assert.equal(kv.writes(), 1);
  kv.reset();
  assert.equal(await s.put(trendPage(all, 3), true, NOW + TREND_SNAP_MS), 0);
  assert.equal(kv.writes() + kv.deletes(), 0);
  // 行的 ts 往后挪到新一周: 旧块与新块各写一次, 目录加一项
  const moved = { ...all[FX_TREND_ROWS - 1]!, ts: NOW + 8 * DAY };
  assert.equal(await s.put([moved], false, NOW + 8 * DAY), 3);
  assert.deepEqual((await new TrendStore(kv.storage, m.sql).since(NOW + 1)).map((r) => r.k), [moved.k], "新实例读到挪过去的行");
});

test("走势快照: 一周超过 100 KiB 拆成几段, 读回完整", async () => {
  const kv = meteredKv();
  const m = meteredSql();
  const big = Array.from({ length: 1500 }, (_, i): TrendRow => ({ k: `cmt_${i}`, kind: "cmt", ts: NOW - i * 1000, body: { repo: "o/r", url: `https://github.com/o/r/issues/${i}#issuecomment-${"9".repeat(60)}`, pr: false } }));
  const s = new TrendStore(kv.storage, m.sql);
  await s.put(big, false, NOW);
  const idx = kv.map.get(KV_GITHUB_TREND_IDX) as string[];
  assert.ok(idx.length >= 2, `拆成 ${idx.length} 段`);
  for (const k of idx) assert.ok(new TextEncoder().encode(kv.map.get(k) as string).length <= TREND_CHUNK_BYTES);
  assert.equal((await new TrendStore(kv.storage, m.sql).since(0)).length, 1500);
  assert.equal(await s.clear(), idx.length + 1);
  assert.equal(kv.map.size, 0, "清除删掉全部快照键");
});

test("走势低频刷新: 定时同步 3 小时内不拉走势也不写快照; 到点, 没补完, 手动同步才拉", async () => {
  const m = meteredSql();
  const kv = meteredKv();
  const s = svcOf(m, kv);
  let trendCalls = 0;
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    if (url.pathname === "/graphql") {
      if (String(init?.body ?? "").includes("starredRepositories")) trendCalls++;
      return Response.json(TREND_END);
    }
    if (url.pathname === "/user") return Response.json({ login: "me" });
    return Response.json([]);
  }) as typeof fetch;
  await s.secrets.put(OWNER, "tok", "me", ["repo"]);
  const a = s.of(OWNER);
  const done = { cmtDone: true, iDone: true, pDone: true };
  await kv.storage.put(KV_TREND, { ...done, at: Date.now() - TREND_SNAP_MS / 3 } satisfies TrendState);
  m.reset();
  kv.reset();
  await a.sync();
  assert.equal(trendCalls, 0, "3 小时内的定时同步不拉走势");
  assert.equal(m.statements(/gh_trend/).length, 0, "0 行 gh_trend 读写");
  assert.equal(kv.putKeys(SNAP) + kv.putKeys(/^githubTrend$/), 0, "快照与走势状态都不写");
  await a.sync(undefined, true);
  assert.equal(trendCalls, 1, "手动同步照拉");
  await kv.storage.put(KV_TREND, { ...done, at: Date.now() - TREND_SNAP_MS - 1 } satisfies TrendState);
  await a.sync();
  assert.equal(trendCalls, 2, "过了 3 小时的定时同步拉");
  await kv.storage.put(KV_TREND, { cmtDone: false, at: Date.now() } satisfies TrendState);
  await a.sync();
  assert.ok(trendCalls > 2, "没补完历史时每轮都拉 (还会多翻几页)");
});
