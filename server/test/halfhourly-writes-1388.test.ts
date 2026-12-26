import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { KV_GITHUB_ACTIVITY_SYNCED, KV_GITHUB_HOOK_SEEN, KV_GITHUB_PICKS, KV_GITHUB_REPO_IDX } from "../src/constants";
import { ACT_SYNCED_PERSIST_MS, TREND_SNAP_MS } from "../src/github/acct";
import { ActivityStore, activitySchema } from "../src/github/activity";
import { GithubService } from "../src/github/service";
import { MarketStore } from "../src/plugins/market-store";
import { meteredKv, meteredSql } from "./metered";

// #1388 cron halfHourly 单次写: 主人 2026-12-25 逐句计量一轮读 1,696 写 407, 其中
//   gh_activity 逐条 upsert n=100 w=300 (CF 对每条 upsert 都按 表+主键+ts 索引 3 行计, 没变的也计),
//   DELETE ts < 30 天 w=54 (刚插回来的旧事件), KV githubRepoIdx 3, githubActivitySyncedAt 1, hook_seen 1, market_cache 4。
// 改后: 只写新增或变了的动态, 不插超期的, 过期删挪到每天; 同步时刻与目录合并低频落库; 索引没变不写。
const OWNER = "u_owner";
const DAY = 24 * 3600_000;
const ROWS_PER_UPSERT = 3;
const realFetch = globalThis.fetch;
const realNow = Date.now;
afterEach(() => {
  globalThis.fetch = realFetch;
  Date.now = realNow;
});

/** GitHub 用户事件 100 条: 46 条 30 天内, 54 条更早 (与线上那轮的删除数一致)。 */
function events(now: number, fresh = 46, old = 54, extra = 0) {
  // 新事件排在最前 (id 更大, 时间更晚); 原有事件的 id 与时间不随 extra 变
  const at = (i: number) => (i < extra ? now + (extra - i) * 60_000 : i - extra < fresh ? now - (i - extra + 1) * 3_600_000 : now - 31 * DAY - (i - extra) * 3_600_000);
  return Array.from({ length: fresh + old + extra }, (_, i) => ({
    id: String(10_000 - i + extra),
    // 载荷按 id 定, 同一事件每次拉回来一样
    type: "PushEvent",
    created_at: new Date(at(i)).toISOString(),
    repo: { name: "o/r" },
    payload: { ref: "refs/heads/main", size: 1, head: `h${10_000 - i + extra}`, before: `b${10_000 - i + extra}` },
  }));
}

/** 改前的 add: 逐条 upsert 再按保留期删 (原样照抄 #1388 之前的语句), 用来在同一夹具上量改前。 */
function oldAdd(sql: SqlStorage, items: { id: string; ts: number; body: string }[], now: number): void {
  for (const i of items) sql.exec("INSERT INTO gh_activity (id, ts, body) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET body = excluded.body WHERE body != excluded.body", i.id, i.ts, i.body);
  sql.exec("DELETE FROM gh_activity WHERE ts < ?", now - 30 * DAY);
}

test("动态: 同一批 100 条第二轮 0 条写语句, 超期的不插, 30 分钟这轮不跑过期删除 (#1388)", () => {
  const now = Date.now();
  const m = meteredSql();
  activitySchema(m.sql);
  const a = new ActivityStore(m.sql);
  const items = events(now).map((e) => ({ id: e.id, ts: Date.parse(e.created_at), repo: "o/r", kind: "push" as const, title: "t", url: "u" }));
  assert.equal(a.add(items, now), 46, "第一次只插 30 天内的 46 条");
  m.reset();
  assert.equal(a.add(items, now + 1_800_000), 0);
  const writes = m.statements(/^\s*(INSERT|UPDATE|DELETE)/i);
  assert.equal(writes.length, 0, "没变的一条也不写, 不跑删除");
  assert.equal(m.statements(/gh_activity/).length, 1, "只有一条 json_each 读回");
  assert.ok(m.rowsRead() <= 46);
  // 改前: 同一批每轮 100 条 upsert + 1 条删除
  const old = meteredSql();
  old.base.exec("CREATE TABLE gh_activity (id TEXT PRIMARY KEY, ts INTEGER NOT NULL, body TEXT NOT NULL)");
  old.base.exec("CREATE INDEX gh_activity_ts ON gh_activity (ts)");
  const rows = items.map((i) => ({ id: i.id, ts: i.ts, body: JSON.stringify(i) }));
  oldAdd(old.sql, rows, now);
  old.reset();
  oldAdd(old.sql, rows, now + 1_800_000);
  assert.equal(old.statements(/^INSERT/).length, 100);
  assert.equal(old.rowsWritten(/^DELETE/), 54, "改前每轮把刚插回来的 54 条旧事件再删一遍");
  // 过期删除归每天
  assert.equal(a.prune(now + 40 * DAY), 46);
});

/** 一个关注仓库, 动态每轮 ETag 都变 (线上那轮就是 200 拿到新 ETag) 但内容不变。 */
async function harness() {
  const m = meteredSql();
  const kv = meteredKv();
  const s = new GithubService({ TOKEN_SECRET: "s" } as never, m.sql, kv.storage, { sources: () => [] } as never, () => OWNER);
  let etag = 0;
  const base = Date.now();
  let now = base;
  let extra = 0;
  // 同步里取的时刻跟着测试时钟走
  Date.now = () => now;
  globalThis.fetch = (async (input: string) => {
    const url = new URL(input);
    if (url.pathname === "/graphql") return Response.json({ data: {} });
    if (url.pathname === "/user") return Response.json({ login: "me" });
    if (url.pathname === "/users/me/events") return Response.json(events(base, 46, 54, extra), { headers: { etag: `"e${++etag}"` } });
    if (url.pathname === "/repos/o/r") return Response.json({ full_name: "o/r", html_url: "https://github.com/o/r", stargazers_count: 1, default_branch: "main" });
    if (url.pathname.endsWith("/actions/runs")) return Response.json({ workflow_runs: [] });
    return Response.json([]);
  }) as typeof fetch;
  await s.secrets.put(OWNER, "tok", "me", ["repo"]);
  await kv.storage.put(KV_GITHUB_PICKS, { picks: ["o/r"], hidden: [] });
  // 走势已补完且 3 小时内拉过, 本测试只看 30 分钟这轮的固定写
  await kv.storage.put("githubTrend", { cmtDone: true, iDone: true, pDone: true, at: now + DAY });
  const a = s.of(OWNER);
  await a.sync();
  return {
    m,
    kv,
    a,
    tick: (ms: number) => (now += ms),
    more: (n: number) => (extra += n),
    at: () => now,
  };
}

const ACT_WRITES = /gh_activity/;
const kvPuts = (kv: ReturnType<typeof meteredKv>) =>
  kv.putKeys(new RegExp(`^(${[KV_GITHUB_ACTIVITY_SYNCED, KV_GITHUB_HOOK_SEEN, KV_GITHUB_REPO_IDX].join("|")})$`));

test("30 分钟一轮 (动态 ETag 变了内容没变): gh_activity 0 写, 同步时刻 / hook_seen / 仓库目录 0 写; 有新事件才写新事件 (#1388)", async () => {
  const h = await harness();
  h.m.reset();
  h.kv.reset();
  h.tick(1_800_000);
  await h.a.sync();
  const actWrites = h.m.statements(ACT_WRITES).filter((s) => /^\s*(INSERT|UPDATE|DELETE)/i.test(s.q)).length;
  assert.equal(actWrites, 0);
  assert.equal(kvPuts(h.kv), 0, "同步时刻只记内存, 全量时间 2 小时落一次, 目录没变不写");
  // 下一轮 GitHub 上多了 3 条新事件: 只写这 3 条, 同步时刻跟着新内容落一次
  h.m.reset();
  h.kv.reset();
  h.tick(1_800_000);
  h.more(3);
  await h.a.sync();
  const newWrites = h.m.statements(ACT_WRITES).filter((s) => /^\s*INSERT/i.test(s.q)).length;
  assert.equal(newWrites, 3);
  assert.equal(h.kv.putKeys(new RegExp(`^${KV_GITHUB_ACTIVITY_SYNCED}$`)), 1);
  // 页面拿到的同步时刻是内存里最新的
  assert.equal(await h.a.lastSync(), h.at());
  // 没新内容时同步时刻 3 小时落一次
  h.kv.reset();
  h.tick(ACT_SYNCED_PERSIST_MS);
  await h.a.sync();
  assert.equal(h.kv.putKeys(new RegExp(`^${KV_GITHUB_ACTIVITY_SYNCED}$`)), 1);
  const cfRows = newWrites * ROWS_PER_UPSERT;
  console.log(`halfHourly GitHub 动态这块单次写: 改前 300 + 54 + 3 KV = 357 行; 改后 没新事件 0 行, 每条新事件 ${ROWS_PER_UPSERT} 行 (本例 3 条 = ${cfRows} 行)`);
  assert.ok(TREND_SNAP_MS >= ACT_SYNCED_PERSIST_MS);
});

test("市场缓存: 写索引行不 COUNT 全表, 写文件缓存照旧裁 (#1388)", () => {
  const m = meteredSql();
  const st = new MarketStore(m.sql);
  m.reset();
  st.put("idx:a", "{}", 1);
  assert.equal(m.statements(/COUNT\(\*\)/).length, 0, "索引行不数表");
  st.put("f:a:x@1", "{}", 2);
  assert.equal(m.statements(/COUNT\(\*\)/).length, 1, "文件缓存照旧数表裁剪");
});
