import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { GITHUB_PLUGIN, HXOA_PLUGIN } from "@hx-aioa/protocol";
import type { Core } from "../src/core";
import { KV_GITHUB_PICKS, KV_GH_TODO_LINKED } from "../src/constants";
import { LinkedSnap } from "../src/gh/linked-snap";
import { dueTodoIssues } from "../src/gh/todo-sync";
import { TREND_SNAP_MS } from "../src/github/acct";
import { HookFresh } from "../src/github/hook-fresh";
import { githubPlugin } from "../src/github/plugin";
import { GithubService } from "../src/github/service";
import { MIRROR_ASPECTS, MIRROR_FRESH_MS } from "../src/hxoa/gh-mirror";
import { HxoaHub } from "../src/hxoa/plugin";
import { PDataStore } from "../src/plugins/pdata";
import { TodoStore } from "../src/plugins/todos";
import { OWNER_UID, chatCore } from "./chat-core";
import { memKv } from "./github-kv";
import { aspectHost } from "./hxoa-aspects";
import { meteredKv, meteredSql } from "./metered";
import { memSql } from "./sql";

// 走势回应: 回补与评论都到底 (#2074 后续的缺口回补一页就收)
const TREND_END = { data: { viewer: { back: { issueContributions: { pageInfo: { hasNextPage: false }, nodes: [] }, pullRequestContributions: { pageInfo: { hasNextPage: false }, nodes: [] } }, recent: { pageInfo: { hasPreviousPage: false }, nodes: [] } } } };

// #1405 P3: halfHourly 在 hxoad GitHub 直连新鲜的账号上不碰 gh_* 表也不调 GitHub; 待办对账 rev 没变不整组读 pdata
const OWNER = OWNER_UID;
const HXOAD = "https://vps.example";
const ADMIN = "hxadm_abcdefgh12345678";
const T0 = Date.parse("2026-12-25T06:00:00Z");
const realFetch = globalThis.fetch;
const realNow = Date.now;
afterEach(() => {
  globalThis.fetch = realFetch;
  Date.now = realNow;
});

type Hxoad = { synced: number; down: boolean; probes: number; github: number; paths: string[] };

/** 假 GitHub + 假 hxoad: hxoad 的 /v1/github/daily 回 syncedAt, down 时连不上; 计 GitHub 调用次数。 */
function fakeNet(h: Hxoad): void {
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.origin === HXOAD) {
      if (url.pathname === "/v1/admin/hello") return Response.json({ ok: true, server: "hxoad/2.31.0", admin: "aioa", public_url: HXOAD });
      if (url.pathname === "/v1/github/daily") {
        h.probes++;
        if (h.down) throw new TypeError("fetch failed");
        assert.match(new Headers(init?.headers).get("Authorization") ?? "", /^Bearer hxov1\./, "探 hxoad 用总览令牌");
        return Response.json({ login: "me", days: [], openPrs: 0, openIssues: 0, streak: 0, syncedAt: h.synced });
      }
      return new Response("404", { status: 404 });
    }
    h.github++;
    h.paths.push(url.pathname);
    if (url.pathname === "/graphql") return Response.json(TREND_END);
    if (url.pathname === "/user") return Response.json({ login: "me" });
    if (url.pathname === "/repos/o/r") return Response.json({ full_name: "o/r", html_url: "https://github.com/o/r", stargazers_count: 1, default_branch: "main" });
    if (url.pathname.endsWith("/actions/runs")) return Response.json({ workflow_runs: [] });
    return Response.json([]);
  }) as typeof fetch;
}

/** 一个账号 (主人) 启用了 GitHub, 关注 o/r; withMirror 时挂上 hxoa 插件并有一台交过总览公钥的 hxoad。 */
async function setup(withMirror: boolean, trendAt = T0 + 86_400_000) {
  const h: Hxoad = { synced: T0 - 10 * 60_000, down: false, probes: 0, github: 0, paths: [] };
  fakeNet(h);
  Date.now = () => T0;
  const m = meteredSql();
  const kv = meteredKv();
  const svc = new GithubService({ TOKEN_SECRET: "s" } as never, m.sql, kv.storage, { sources: () => [] } as never, () => OWNER);
  await svc.secrets.put(OWNER, "tok", "me", ["repo"]);
  await kv.storage.put(KV_GITHUB_PICKS, { picks: ["o/r"], hidden: [] });
  await kv.storage.put("githubTrend", { cmtDone: true, iDone: true, pDone: true, at: trendAt });
  // 同 Hub 的 init (#1751): 启用了的账号先补齐表, 之后同步不碰表结构
  svc.schema([OWNER], [OWNER]);
  const t = chatCore();
  const plugs = [{ id: GITHUB_PLUGIN, svc, aspects: {} }];
  if (withMirror) {
    const hub = new HxoaHub({ TOKEN_SECRET: "s3cret" } as never, memSql(), OWNER);
    const conn = (await hub.of(OWNER).add({ name: "VPS", base: HXOAD, token: ADMIN })).id;
    hub.push.save({ conn, u: OWNER, secret: "x", url: "", state: "on", tried: T0, error: "" });
    hub.push.markOv(conn, true);
    plugs.push({ id: HXOA_PLUGIN, svc: hub as never, aspects: MIRROR_ASPECTS as never });
  }
  const host = aspectHost(() => t.core, plugs);
  const changed: string[] = [];
  Object.assign(t.core, { l2a: { ...host, users: () => [OWNER], publish: (uid: string, ev: string) => void (ev === "core.pdata.changed" && changed.push(uid)) } });
  const ctx = { core: () => t.core as Core } as never;
  const run = () => githubPlugin.cron!.halfHourly!(svc as never, ctx) as Promise<{ ok: boolean; repos: number } | null>;
  return { h, m, kv, run, changed };
}

const GH_TABLE = /\bgh_[a-z_]+/;

test("hxoad 直连新鲜, 走势快照没到点: 一次 halfHourly 的 GitHub 读写为 0 (gh_* 表 0 条语句, GitHub 0 次调用, KV 只读走势状态 1 行)", async () => {
  const s = await setup(true);
  s.m.reset();
  s.kv.reset();
  const r = await s.run();
  assert.equal(r, null, "没有要同步的账号");
  assert.equal(s.h.probes, 1, "只问了 hxoad 一次");
  assert.equal(s.h.github, 0);
  assert.equal(s.m.statements(GH_TABLE).length, 0);
  assert.equal(s.m.rowsRead(), 0, "没到点不读令牌");
  assert.equal(s.m.rowsWritten(), 0);
  assert.equal(s.kv.reads(), 1, "#2074: 看一眼走势到没到点");
  assert.equal(s.kv.writes(), 0);
  assert.deepEqual(s.changed, []);
});

test("#2074 hxoad 直连新鲜, 走势快照到点: 只刷走势 (1 次 GraphQL), 不同步仓库与动态, 不碰 gh_* 表; 刷完叫开着的界面重取", async () => {
  const s = await setup(true, T0 - TREND_SNAP_MS - 1);
  s.m.reset();
  s.kv.reset();
  const r = await s.run();
  assert.ok(r && r.ok && r.repos === 0, "只刷快照");
  assert.deepEqual(s.h.paths, ["/graphql"], "不拉仓库, 动态, 热力");
  assert.equal(s.m.statements(GH_TABLE).length, 0);
  assert.equal(s.m.rowsWritten(), 0);
  assert.equal(s.kv.writes(), 1, "只写走势状态 (这次没有新行)");
  assert.equal(((await s.kv.storage.get("githubTrend")) as { at: number }).at, T0);
  assert.deepEqual([...new Set(s.changed)], [OWNER]);
  // 刚刷过: 下一轮 (半小时后) 不再拉
  s.h.paths.length = 0;
  Date.now = () => T0 + 30 * 60_000;
  assert.equal(await s.run(), null);
  assert.deepEqual(s.h.paths, []);
});

test("hxoad 直连不可用 (连不上 / 70 分钟没拉过 / 没装 hxoa 插件): 与改前同样同步", async () => {
  // 改前的基线: 没有 hxoa 插件, 切点只有 core: 不新鲜
  const base = await setup(false);
  base.m.reset();
  base.kv.reset();
  await base.run();
  const want = { gh: base.m.statements(GH_TABLE).length, read: base.m.rowsRead(), written: base.m.rowsWritten(), github: base.h.github };
  assert.ok(want.gh > 0 && want.github > 0, "基线确实在同步");
  for (const bad of [(h: Hxoad) => void (h.down = true), (h: Hxoad) => void (h.synced = T0 - MIRROR_FRESH_MS - 1), (h: Hxoad) => void (h.synced = 0)]) {
    const s = await setup(true);
    bad(s.h);
    s.m.reset();
    s.kv.reset();
    s.h.github = 0;
    const r = await s.run();
    assert.ok(r && r.ok, "照旧同步");
    assert.deepEqual({ gh: s.m.statements(GH_TABLE).length, read: s.m.rowsRead(), written: s.m.rowsWritten(), github: s.h.github }, want);
  }
});

// ---- 待办 ----

const SCAN = /FROM pdata WHERE acct = \? AND plugin = \? AND coll = \? AND id >= \?/;
const GROUPS = ["1001", "1002", "1003"];

/** 主人 3 个群共 180 条待办, 其中 30 条关联了 issue (同线上量级: 整组读约 365 行)。 */
function todos(sqlBase: SqlStorage) {
  const m = meteredSql(sqlBase);
  const store = new TodoStore(sqlBase, new PDataStore(m.sql), () => OWNER, (fn) => fn());
  return { m, store };
}

function seed(store: TodoStore): void {
  for (const [g, grp] of GROUPS.entries()) {
    const items = Array.from({ length: 60 }, (_, i) => ({ id: `t${i}`, title: `待办 ${i}`, ...(i < 10 ? { repo: "o/r", issue: g * 100 + i + 1 } : {}) }));
    const r = store.upsert(grp, items, T0);
    assert.ok(typeof r !== "string", String(r));
  }
}

const pdataRows = (m: ReturnType<typeof meteredSql>) => m.rowsRead(/\bpdata\b/);

test("待办对账: 冷唤醒 rev 没变时 pdata 读 ≤5 行, 不整组扫; rev 变了才整组读并落一条 KV", async () => {
  const sqlBase = memSql();
  const kv = meteredKv(memKv());
  {
    const { store } = todos(sqlBase);
    seed(store);
  }
  // 改前: 每轮 linked() 冷读整组
  const before = todos(sqlBase);
  before.m.reset();
  assert.equal(before.store.linked().length, 30);
  const full = pdataRows(before.m);
  assert.ok(full >= 180, `整组读 ${full} 行`);
  // 第一轮: 没有快照, 整组读一次, 落一条 KV
  const first = todos(sqlBase);
  const snap1 = new LinkedSnap(kv.storage, KV_GH_TODO_LINKED);
  kv.reset();
  assert.equal((await snap1.get(first.store)).length, 30);
  assert.equal(kv.putKeys(/^gh_todo_linked$/), 1);
  // 下一轮 cron: DO 已休眠, 内存全丢 (新的 PDataStore 与快照对象), 待办没人动
  const cold = todos(sqlBase);
  const snap2 = new LinkedSnap(kv.storage, KV_GH_TODO_LINKED);
  cold.m.reset();
  kv.reset();
  const list = await snap2.get(cold.store);
  assert.equal(list.length, 30);
  assert.equal(cold.m.statements(SCAN).length, 0, "不整组扫");
  const coldRows = pdataRows(cold.m);
  assert.ok(coldRows <= 5, `rev 没变只查 rev: ${coldRows} 行`);
  assert.equal(kv.writes(), 0, "没变不写");
  assert.equal(kv.reads(), 1);
  // 对账本身也不再读 pdata
  cold.m.reset();
  const due = await dueTodoIssues({} as Core, new HookFresh(memKv().storage, "x"), T0, list);
  assert.equal(due.keys.size, 30);
  assert.equal(pdataRows(cold.m), 0);
  // 有人改了一条待办: rev 变了, 整组读一次并更新快照
  cold.store.upsert("1001", [{ id: "t11", title: "改过" }], T0 + 1);
  const warm = todos(sqlBase);
  const snap3 = new LinkedSnap(kv.storage, KV_GH_TODO_LINKED);
  warm.m.reset();
  kv.reset();
  assert.equal((await snap3.get(warm.store)).length, 30);
  assert.ok(warm.m.statements(SCAN).length > 0, "rev 变了照旧整组读");
  assert.equal(kv.putKeys(/^gh_todo_linked$/), 1);
  console.log(`待办 halfHourly pdata 读: 改前每轮 ${full} 行; 改后 rev 没变 ${coldRows} 行 + 1 条 KV 读`);
});
