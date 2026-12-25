import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { OWNER, hub, row } from "./sdk-fixture";
import { memSql } from "./sql";
import { wrows } from "./wrows";
import { fakeD1 } from "./d1-fake";

// #1438: 待办 (声明 pdata.store = "d1") 的读写走内存引擎, Hub SQLite 一行不写; D1 每次写几行, 冷唤醒读几行; 存量一次迁移
const { MAX_PDATA_ROWS, TODO_COLL, TODO_PLUGIN } = await import("@hx-aioa/protocol");
const { PDATA_ROUTES } = await import("../src/plugins/api-pdata");
const { PDataStore } = await import("../src/plugins/pdata");
const { TodoStore } = await import("../src/plugins/todos");
const { TodoRemind, TODO_AT } = await import("../src/plugins/todo-remind");
const { todoPlugin } = await import("../src/plugins/todo-plugin");
const { pdataD1Plugins } = await import("../src/plugins/seed");
const { FAIL_KEY, PDATA_T, SEQ_T, VER_T } = await import("../src/plugins/pdata-d1");
const { Timers } = await import("../src/timers");

type Store = InstanceType<typeof PDataStore>;
type D1 = ReturnType<typeof fakeD1>;
const P = TODO_PLUGIN;
const MIN = 60_000;
const NOW = Date.UTC(2027, 0, 1);
const ATS = { [P]: TODO_AT };
const manifest = JSON.parse(readFileSync(new URL("../../plugins/hengxin666.todo/plugin.json", import.meta.url), "utf8"));
const PUT_ROUTE = PDATA_ROUTES.find((r) => r.method === "PUT")!;
const DEL_ROUTE = PDATA_ROUTES.find((r) => r.method === "DELETE")!;
const plain = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** 测试用边缘缓存: 记下命中与写入次数。 */
function fakeCache() {
  const m = new Map<string, string>();
  const n = { hit: 0, miss: 0, put: 0 };
  const cache = {
    match: async (u: string) => (m.has(u) ? (n.hit++, new Response(m.get(u))) : (n.miss++, undefined)),
    put: async (u: string, r: Response) => void (n.put++, m.set(u, await r.text())),
  } as unknown as Cache;
  return { cache, n, keys: () => [...m.keys()] };
}

function fakeStorage() {
  const kv = new Map<string, unknown>();
  let alarm: number | null = null;
  return {
    get: async (k: string) => kv.get(k),
    put: async (k: string, v: unknown) => void kv.set(k, v),
    delete: async (k: string) => kv.delete(k),
    getAlarm: async () => alarm,
    setAlarm: async (t: number) => void (alarm = t),
    deleteAlarm: async () => void (alarm = null),
  } as unknown as DurableObjectStorage;
}

const d1Opts = (d1: D1, cache: Cache | null = null) => ({ db: d1.d1, hub: "", plugins: [P], cache });

/** 一套待办: 计写行的 Hub SQL, 通用 pdata 接口, TodoStore, 到点提醒; withD1 为假时是改前的路径 (存 Hub)。 */
async function rig(withD1: boolean) {
  const w = wrows(memSql());
  const d1 = fakeD1();
  const edge = fakeCache();
  const pdata = new PDataStore(w.sql, ATS, withD1 ? d1Opts(d1, edge.cache) : undefined);
  await pdata.load();
  const todos = new TodoStore(w.sql, pdata, () => OWNER, (fn) => fn());
  const { core } = hub({ [P]: { ...todoPlugin, create: () => ({ remind: { kick: () => undefined } }) } }, [row(P, manifest)], { [OWNER]: [P] });
  Object.assign(core, { pdata, sockets: { clients: () => [], toAllClients: () => undefined, chatSockets: () => [] }, registry: { allow: () => true }, chats: { byKey: () => ({ meta: {}, agent: { plugin: P } }) } });
  const call = async (route: typeof PUT_ROUTE, id: string, init: RequestInit, q = "") => {
    const url = new URL(`http://x/api/v1/pdata/${P}/${TODO_COLL}/${id}${q}`);
    const res = await route.handler({ core, who: { owner: true }, url, params: route.re.exec(url.pathname)!.slice(1), req: new Request(url, init) } as never);
    assert.equal(res.status, 200, await res.clone().text());
    return ((await res.json()) as { item: { ver: number } }).item;
  };
  const storage = fakeStorage();
  await storage.put("todo_remind_last", NOW - MIN);
  const sent: string[] = [];
  const remind = new TodoRemind(pdata, new Timers(storage), storage, async (d) => void sent.push(d.id), () => true);
  w.n.w = 0;
  d1.reset();
  return { w, d1, edge, pdata, todos, remind, sent, put: (id: string, ver: number, body: unknown) => call(PUT_ROUTE, id, { method: "PUT", body: JSON.stringify({ ver, body }) }), del: (id: string, ver: number) => call(DEL_ROUTE, id, { method: "DELETE" }, `?ver=${ver}`) };
}

type Rig = Awaited<ReturnType<typeof rig>>;
const todoBody = (title: string, extra: Record<string, unknown> = {}) => ({ channel: "c1", title, state: "open", prio: 2, created: 1, ...extra });

// 待办的全部写路径: 接口新建, 改, 删; TodoStore 新建, 勾选 (周期推进), 撤销推进, GitHub 同步, 删除; 提醒排程与到点
const STEPS: [string, (r: Rig) => Promise<unknown> | unknown][] = [
  ["接口 新建", (r) => r.put("c1:a", 0, todoBody("交电费", { due: NOW + 30 * MIN, remind: 10 }))],
  ["接口 改", (r) => r.put("c1:a", 1, todoBody("交电费 (改)", { due: NOW + 30 * MIN, remind: 10 }))],
  ["接口 删", (r) => r.del("c1:a", 2)],
  ["TodoStore 新建", (r) => r.todos.upsert("c2", [{ id: "w", title: "周报", due: NOW + 2 * MIN, remind: 0, every: { unit: "week", n: 1 } }], NOW - MIN)],
  ["TodoStore 勾选 (周期推进)", (r) => r.todos.upsert("c2", [{ id: "w", state: "done" }], NOW - MIN)],
  ["TodoStore 撤销推进", (r) => r.todos.undoRoll("c2", "w", OWNER, NOW - MIN)],
  ["TodoStore 关联 issue", (r) => r.todos.upsert("c2", [{ id: "g", title: "修 bug", repo: "o/r", issue: 7 }], NOW - MIN)],
  ["TodoStore GitHub 同步", (r) => r.todos.setGh("c2", "g", { state: "open", comments: 1, synced: 1 })],
  ["提醒 排程", (r) => r.remind.plan()],
  ["提醒 到点", (r) => r.remind.fire(NOW + 3 * MIN)],
  ["TodoStore 删", (r) => r.todos.remove("c2", "g")],
];

async function measure(withD1: boolean) {
  const r = await rig(withD1);
  const per: { name: string; hub: number; d1w: number; d1stmts: number }[] = [];
  for (const [name, fn] of STEPS) {
    r.w.n.w = 0;
    r.d1.reset();
    await fn(r);
    await r.pdata.settle();
    per.push({ name, hub: r.w.n.w, d1w: r.d1.written(), d1stmts: r.d1.statements() });
  }
  return { r, per };
}

test("待办插件声明存 D1, 内核按声明收集 (不点名插件)", () => {
  assert.deepEqual(pdataD1Plugins(), [P]);
});

test("待办路径 Hub SQLite 写 0 行: 接口 PUT/DELETE, TodoStore 新建/勾选/周期/撤销/GitHub 同步/删, 提醒排程与到点; 改前同样操作的 Hub 写行数打印对照", async () => {
  const before = await measure(false);
  const after = await measure(true);
  assert.deepEqual(after.per.map((p) => [p.name, p.hub]), STEPS.map(([n]) => [n, 0]), "存 D1 后待办路径 Hub 一行不写");
  assert.ok(before.per.reduce((n, p) => n + p.hub, 0) > 0, "改前确实写 Hub");
  assert.deepEqual(after.r.sent, ["c2:w"], "提醒照常到点");
  assert.deepEqual(plain(after.r.todos.list("c2")), plain(before.r.todos.list("c2")), "两条路径的结果一样");
  // 接口按当前时间写 updated, 其余逐字段一样
  const noTime = (r: Rig) => plain(r.pdata.list(OWNER, P, TODO_COLL).items.map(({ updated: _u, ...it }) => it));
  assert.deepEqual(noTime(after.r), noTime(before.r));
  const rows = STEPS.map(([n], i) => ({ 步骤: n, "改前 Hub 写": before.per[i]!.hub, "改后 Hub 写": after.per[i]!.hub, "改后 D1 写": after.per[i]!.d1w, "D1 语句": after.per[i]!.d1stmts }));
  console.log("#1438 每一步的行写 (Hub 按 CF 口径含索引, D1 按 fakeD1 口径):");
  console.table(rows);
});

test("D1 每次写的行数与冷唤醒读行数 (快照命中 / 未命中)", async () => {
  const d1 = fakeD1();
  const edge = fakeCache();
  const s = new PDataStore(memSql(), ATS, d1Opts(d1, edge.cache));
  await s.load();
  const step = async (fn: () => unknown) => {
    d1.reset();
    fn();
    await s.settle();
    return { w: d1.written(), r: d1.read(), stmts: d1.statements() };
  };
  const create = await step(() => s.put(OWNER, P, TODO_COLL, "c1:x", 0, todoBody("新建")));
  const update = await step(() => s.put(OWNER, P, TODO_COLL, "c1:x", 1, todoBody("改")));
  const remove = await step(() => s.remove(OWNER, P, TODO_COLL, "c1:x", 2));
  const two = await step(() => (s.put(OWNER, P, TODO_COLL, "c1:y", 0, todoBody("y")), s.put(OWNER, P, TODO_COLL, "c1:y", 1, todoBody("y2"))));
  assert.deepEqual([create.w, update.w, remove.w], [2, 2, 2], "数据行 1 + 版本行 1");
  assert.equal(two.w, 2, "一个请求里同一行改两次只落最后一次");
  for (let i = 0; i < 40; i++) s.put(OWNER, P, TODO_COLL, `c2:${i}`, 0, todoBody(`b${i}`, { channel: "c2" }));
  await s.settle();
  const total = s.withPrefix(OWNER, P, TODO_COLL, "").length;
  const cold = async (cache: Cache | null) => {
    d1.reset();
    const back = new PDataStore(memSql(), ATS, d1Opts(d1, cache));
    await back.load();
    assert.deepEqual(plain(back.withPrefix(OWNER, P, TODO_COLL, "")), plain(s.withPrefix(OWNER, P, TODO_COLL, "")));
    assert.equal(back.rev(OWNER, P), s.rev(OWNER, P));
    return d1.read();
  };
  const hit = await cold(edge.cache);
  const miss = await cold(fakeCache().cache);
  assert.equal(hit, 1, "快照命中只读版本行");
  const stored = (d1Rows(d1) as unknown[]).length;
  assert.equal(miss, 1 + stored, "未命中: 版本行 1 + 整份行 (含墓碑; 没清除过, 计数表没有行)");
  console.log("#1438 D1 行写/读:");
  console.table([
    { 操作: "新建一条", "D1 写": create.w, "D1 读": create.r, 语句: create.stmts },
    { 操作: "改一条", "D1 写": update.w, "D1 读": update.r, 语句: update.stmts },
    { 操作: "删一条 (墓碑)", "D1 写": remove.w, "D1 读": remove.r, 语句: remove.stmts },
    { 操作: "同一行一个请求改两次", "D1 写": two.w, "D1 读": two.r, 语句: two.stmts },
    { 操作: `冷唤醒 快照命中 (${total} 条活行)`, "D1 写": 0, "D1 读": hit, 语句: 1 },
    { 操作: `冷唤醒 快照未命中 (${total} 条活行)`, "D1 写": 0, "D1 读": miss, 语句: 3 },
  ]);
});

// 存量: 两个账号, 有墓碑, 清除过 (清除下限 + 回收线), 满额回收过墓碑 (gc)
function seedHub(sql: SqlStorage) {
  sql.exec("CREATE TABLE IF NOT EXISTS ev_meta (k TEXT PRIMARY KEY, v)");
  const old = new PDataStore(sql, ATS);
  for (let i = 0; i < 30; i++) old.put(OWNER, P, TODO_COLL, `c1:t${i}`, 0, todoBody(`t${i}`, i % 3 ? {} : { due: NOW + (i + 1) * MIN, remind: 0 }), NOW - MIN);
  for (const i of [1, 4, 7]) old.remove(OWNER, P, TODO_COLL, `c1:t${i}`, 1, NOW - MIN);
  old.put("u2", P, TODO_COLL, "c9:a", 0, todoBody("a", { channel: "c9" }), NOW - MIN);
  old.purge("u2", P);
  old.put("u2", P, TODO_COLL, "c9:b", 0, todoBody("b", { channel: "c9" }), NOW - MIN);
  for (let i = 0; i < MAX_PDATA_ROWS; i++) old.put("u3", P, TODO_COLL, `g:${i}`, 0, {}, NOW - MIN);
  old.remove("u3", P, TODO_COLL, "g:0", 1, NOW - MIN);
  old.remove("u3", P, TODO_COLL, "g:1", 1, NOW - MIN);
  old.put("u3", P, TODO_COLL, "g:new", 0, { n: 1 }, NOW - MIN);
  old.put(OWNER, "a.x", "items", "keep", 0, { other: 1 });
  return old;
}

const ACCTS = [OWNER, "u2", "u3"];
const view = (s: Store, since: Record<string, number> = {}) => plain(ACCTS.map((a) => [s.list(a, P, TODO_COLL, since[a] ?? 0, 200), s.withPrefix(a, P, TODO_COLL, "c1:"), s.rev(a, P), s.list(a, P, TODO_COLL, 1, 200).reset ?? false]).concat([s.due(P, TODO_COLL, 0, Number.MAX_SAFE_INTEGER, 100)]));
const hubRows = (sql: SqlStorage) => ["pdata", "pdata_at", "pdata_seq", "pdata_gc"].map((t) => sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t} WHERE plugin = ?`, P).one().n).concat(sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM pdata_at_v WHERE plugin = ?", P).one().n);
const d1Rows = (d1: D1) => plain(d1.db.prepare(`SELECT acct, plugin, coll, id, ver, rev, updated, deleted, body FROM ${PDATA_T} ORDER BY acct, coll, id`).all());

test("存量迁移: 行与 rev 不变, Hub 待办行删光 (别的插件不动), 迁移后增量与迁移前一致", async () => {
  const sql = memSql();
  const old = seedHub(sql);
  const since = { [OWNER]: 20, u2: 1, u3: 1500 };
  const pre = view(old, since);
  const hubBefore = plain(sql.exec(`SELECT acct, plugin, coll, id, ver, rev, updated, deleted, body FROM pdata WHERE plugin = ? ORDER BY acct, coll, id`, P).toArray());
  const seqBefore = plain(sql.exec("SELECT s.acct, s.rev, s.n, COALESCE(g.rev, 0) AS gc FROM pdata_seq s LEFT JOIN pdata_gc g ON g.acct = s.acct AND g.plugin = s.plugin WHERE s.plugin = ? ORDER BY s.acct", P).toArray());
  assert.ok(hubRows(sql).every((n) => n > 0));
  const d1 = fakeD1();
  const s = new PDataStore(sql, ATS, d1Opts(d1));
  await s.load();
  assert.deepEqual(hubRows(sql), [0, 0, 0, 0, 0], "Hub 里这个插件的 pdata / pdata_at / pdata_seq / pdata_gc / pdata_at_v 删光");
  assert.equal(sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM pdata WHERE plugin = 'a.x'").one().n, 1, "别的插件的行不动");
  assert.deepEqual(d1Rows(d1), hubBefore, "D1 行与 Hub 原来的一模一样 (含墓碑, ver, rev, updated)");
  assert.deepEqual(plain(d1.db.prepare(`SELECT acct, rev, n, gc FROM ${SEQ_T} ORDER BY acct`).all()), seqBefore, "清除下限, 行数, 回收线一起搬");
  assert.deepEqual(view(s, since), pre, "list since 旧 rev 的增量, 前缀读, rev, reset, due 与迁移前一致");
  d1.reset();
  const again = new PDataStore(sql, ATS, d1Opts(d1));
  await again.load();
  assert.equal(d1.written(), 0, "重跑: Hub 已没有存量, 不再写 D1");
  assert.deepEqual(view(again, since), pre);
});

test("迁移中 D1 失败: Hub 行不删, 继续用 Hub 库服务, 6 小时内不重试; 过了重试期再 load 幂等补齐 (半途写过的以 Hub 新版为准)", async () => {
  const sql = memSql();
  const old = seedHub(sql);
  // 第二批数据写入时失败: 第一批已提交, 制造 "搬了一半"
  for (let i = 0; i < 160; i++) old.put("u4", P, TODO_COLL, `big:${i}`, 0, { pad: "x".repeat(14_000) }, NOW - MIN);
  const pre = view(old);
  const d1 = fakeD1();
  const batch = d1.d1.batch.bind(d1.d1);
  let calls = 0;
  let failOn = 3;
  (d1.d1 as { batch: unknown }).batch = async (list: never[]) => (++calls === failOn ? Promise.reject(new Error("D1 暂时不可用")) : batch(list));
  const errs: unknown[] = [];
  const err = console.error;
  console.error = (...a: unknown[]) => void errs.push(a);
  const s = new PDataStore(sql, ATS, d1Opts(d1));
  await s.load(NOW);
  console.error = err;
  assert.equal(errs.length, 1, "报错日志一条");
  assert.ok((d1Rows(d1) as unknown[]).length > 0, "第一批已在 D1");
  assert.ok(hubRows(sql).every((n) => n > 0), "D1 没全成功, Hub 行一行不删");
  assert.equal(sql.exec<{ v: number }>("SELECT v FROM ev_meta WHERE k = ?", FAIL_KEY).one().v, NOW, "记下失败时间");
  assert.deepEqual(view(s), pre, "回落 Hub 库照常读");
  const r = s.put(OWNER, P, TODO_COLL, "c1:t0", 1, todoBody("回落期间改的"), NOW);
  assert.ok("ok" in r && r.ok.ver === 2, "回落期间照常写 (Hub)");
  assert.ok(!s.needsLoad(NOW + MIN), "6 小时内不重试");
  failOn = 0;
  const later = NOW + 7 * 3_600_000;
  const s2 = new PDataStore(sql, ATS, d1Opts(d1));
  await s2.load(NOW + MIN);
  assert.ok(hubRows(sql)[0]! > 0, "换了实例, 仍在重试期内也不搬");
  await s2.load(later);
  assert.deepEqual(hubRows(sql), [0, 0, 0, 0, 0]);
  assert.equal(sql.exec("SELECT 1 FROM ev_meta WHERE k = ?", FAIL_KEY).toArray().length, 0, "成功后清掉失败标记");
  const got = s2.get(OWNER, P, TODO_COLL, "c1:t0")!;
  assert.equal((got.body as { title: string }).title, "回落期间改的", "半途搬过的旧版被 Hub 上更新的 rev 覆盖");
  assert.equal((d1Rows(d1) as unknown[]).length, 30 + 1 + MAX_PDATA_ROWS + 160, "没有重复行");
  assert.ok((d1.db.prepare(`SELECT v FROM ${VER_T}`).get() as { v: number }).v > 1, "每批都带版本行");
});

test("D1 装入失败 (迁移后): 读空写报错不落 Hub, 稍后再装就恢复", async () => {
  const d1 = fakeD1();
  const s = new PDataStore(memSql(), ATS, d1Opts(d1));
  await s.load();
  s.put(OWNER, P, TODO_COLL, "c1:a", 0, todoBody("a"));
  await s.settle();
  const all = d1.d1.prepare.bind(d1.d1);
  let down = true;
  (d1.d1 as { prepare: unknown }).prepare = (q: string) => (down ? { bind: () => ({ first: async () => Promise.reject(new Error("D1 不通")) }) } : all(q));
  const err = console.error;
  console.error = () => undefined;
  const sql = memSql();
  const back = new PDataStore(sql, ATS, d1Opts(d1));
  await back.load(NOW);
  console.error = err;
  assert.equal(back.withPrefix(OWNER, P, TODO_COLL, "").length, 0);
  assert.ok("error" in back.put(OWNER, P, TODO_COLL, "c1:b", 0, todoBody("b")), "没装入不接写, 免得盖掉 D1 里的");
  assert.equal(sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM pdata").one().n, 0, "不落 Hub");
  assert.ok(!back.needsLoad(NOW + 1000) && back.needsLoad(NOW + 61_000), "一分钟后再试");
  down = false;
  await back.load(NOW + 61_000);
  assert.equal(back.get(OWNER, P, TODO_COLL, "c1:a")?.ver, 1);
});

test("没绑 D1: 声明了 D1 的插件照旧存 Hub SQLite", async () => {
  const sql = memSql();
  const s = new PDataStore(sql, ATS, { db: undefined, hub: "", plugins: [P] });
  await s.load();
  assert.ok(!s.needsLoad());
  s.put(OWNER, P, TODO_COLL, "c1:a", 0, todoBody("a"));
  assert.equal(sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM pdata WHERE plugin = ?", P).one().n, 1);
});

test("落库失败留队列, 下次 settle 按原顺序补上; 实例删了 D1 那份一起删", async () => {
  const d1 = fakeD1();
  const s = new PDataStore(memSql(), ATS, d1Opts(d1));
  await s.load();
  const batch = d1.d1.batch.bind(d1.d1);
  let fail = true;
  (d1.d1 as { batch: unknown }).batch = async (list: never[]) => (fail ? Promise.reject(new Error("D1 暂时不可用")) : batch(list));
  const err = console.error;
  console.error = () => undefined;
  s.put(OWNER, P, TODO_COLL, "c1:a", 0, todoBody("a"));
  await s.settle();
  console.error = err;
  s.put(OWNER, P, TODO_COLL, "c1:a", 1, todoBody("a2"));
  s.remove(OWNER, P, TODO_COLL, "c1:a", 2);
  fail = false;
  await s.settle();
  const back = new PDataStore(memSql(), ATS, d1Opts(d1));
  await back.load();
  assert.deepEqual(plain(back.get(OWNER, P, TODO_COLL, "c1:a")), plain(s.get(OWNER, P, TODO_COLL, "c1:a")));
  await s.wipe();
  assert.equal((d1Rows(d1) as unknown[]).length, 0);
  const fresh = new PDataStore(memSql(), ATS, d1Opts(d1));
  await fresh.load();
  assert.equal(fresh.rev(OWNER, P), 0);
});

test("并发入口: 别的入口已取走这次写的一批时, 本入口的 settle 也等它写完", async () => {
  const d1 = fakeD1();
  const s = new PDataStore(memSql(), ATS, d1Opts(d1));
  await s.load();
  const batch = d1.d1.batch.bind(d1.d1);
  let release = () => undefined as void;
  const gate = new Promise<void>((r) => (release = r));
  (d1.d1 as { batch: unknown }).batch = async (list: never[]) => (await gate, batch(list));
  s.put(OWNER, P, TODO_COLL, "c1:a", 0, todoBody("a"));
  const first = s.settle();
  let second = false;
  const other = s.settle().then(() => (second = true));
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(second, false, "第一批还没写完");
  release();
  await Promise.all([first, other]);
  assert.equal((d1Rows(d1) as unknown[]).length, 1);
});
