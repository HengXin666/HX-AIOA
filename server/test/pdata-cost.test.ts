import assert from "node:assert/strict";
import { test } from "node:test";
import { memSql } from "./sql";

// pdata 每次写与待办提醒只按主键与索引读几行, 不随行数变多 (#379): 记下执行的语句, 逐条看 EXPLAIN QUERY PLAN
const { MAX_PDATA_ROWS, TODO_COLL, TODO_PLUGIN } = await import("@hx-aioa/protocol");
const { PDataStore } = await import("../src/plugins/pdata");
const { TodoRemind, TODO_AT } = await import("../src/plugins/todo-remind");
const { Timers } = await import("../src/timers");

const A = "u1";
const P = "a.x";
const C = "items";
const MIN = 60_000;

type Log = { q: string; b: unknown[] }[];

function traced(): { sql: SqlStorage; log: Log } {
  const sql = memSql();
  const log: Log = [];
  const exec = sql.exec.bind(sql);
  return { sql: { exec: (q: string, ...b: unknown[]) => (log.push({ q, b }), exec(q, ...b)) } as unknown as SqlStorage, log };
}

// 读行随表变大的步骤: 扫表, 或只按 (账号, 插件) 等前缀范围走索引却既没有 LIMIT, 也不是对索引下一列取 MIN / MAX
// (后者 SQLite 一步定位)。EXPLAIN QUERY PLAN 对两者都写 SEARCH, 所以按索引的列再判一次
function unbounded(sql: SqlStorage, log: Log): string[] {
  const cols = (idx: string) => sql.exec<{ name: string }>(`SELECT name FROM pragma_index_info('${idx}')`).toArray().map((r) => r.name);
  const pk = cols("sqlite_autoindex_pdata_1");
  return log
    .filter(({ q }) => /^\s*(select|with|update|delete)/i.test(q))
    .flatMap(({ q, b }) =>
      sql
        .exec<{ detail: string }>(`EXPLAIN QUERY PLAN ${q}`, ...b)
        .toArray()
        .map((r) => r.detail)
        .filter((d) => {
          if (/^SCAN pdata/.test(d)) return true;
          const m = /^SEARCH pdata(_at)? USING (?:COVERING )?INDEX (\w+) \((.*)\)$/.exec(d);
          if (!m) return false;
          const eq = m[3]!.split(" AND ").filter((c) => c.endsWith("=?")).map((c) => c.slice(0, -2));
          if (!m[1] && pk.every((c) => eq.includes(c))) return false;
          const next = cols(m[2]!)[eq.length];
          return !/\bLIMIT\b/i.test(q) && !(next && new RegExp(`\\b(MIN|MAX)\\(${next}\\)`, "i").test(q));
        })
        .map((d) => `${d} <- ${q}`),
    );
}

function fill(s: InstanceType<typeof PDataStore>, n: number, colls = ["items", "notes", "tags"]) {
  for (let i = 0; i < n; i++) s.put(A, P, colls[i % colls.length]!, `i${i}`, 0, { i });
}

test("写入不随行数变贵: 新建, 改, 删, 复活, 读增量都只走主键与索引, 语句数一样", () => {
  const counts: number[][] = [];
  for (const n of [10, MAX_PDATA_ROWS - 1]) {
    const { sql, log } = traced();
    const s = new PDataStore(sql);
    fill(s, n);
    const steps: [string, () => unknown][] = [
      ["新建", () => s.put(A, P, C, "new", 0, { t: 1 })],
      ["改", () => s.put(A, P, C, "new", 1, { t: 2 })],
      ["删", () => s.remove(A, P, C, "new", 2)],
      ["复活", () => s.put(A, P, C, "new", 3, { t: 3 })],
      ["读增量", () => s.list(A, P, C, 5)],
    ];
    const per: number[] = [];
    for (const [name, fn] of steps) {
      log.length = 0;
      fn();
      per.push(log.length);
      assert.deepEqual(unbounded(sql, log), [], `${name} (N = ${n}) 扫了表`);
    }
    counts.push(per);
  }
  assert.deepEqual(counts[0], counts[1], "行数从 10 到上限, 每种写法的语句数一样");
});

test("判据自检: 改之前的计数, 跨集合 MAX(rev), 全表筛待办都会被判成随表变大", () => {
  const { sql, log } = traced();
  new PDataStore(sql);
  log.length = 0;
  sql.exec("SELECT COUNT(*) AS n FROM pdata WHERE acct = ? AND plugin = ?", A, P);
  sql.exec("SELECT MAX(rev) AS m FROM pdata WHERE acct = ? AND plugin = ?", A, P);
  sql.exec("SELECT acct, id FROM pdata WHERE plugin = ? AND coll = ? AND deleted = 0", P, C);
  assert.equal(unbounded(sql, log).length, 3);
});

test("满了回收最早的墓碑: 走 pdata_tomb 一步定位, 不扫表", () => {
  const { sql, log } = traced();
  const s = new PDataStore(sql);
  fill(s, MAX_PDATA_ROWS);
  s.remove(A, P, "notes", "i1", 1);
  s.remove(A, P, "items", "i0", 1);
  log.length = 0;
  assert.ok("ok" in s.put(A, P, C, "over", 0, {}));
  assert.deepEqual(unbounded(sql, log), []);
  const plan = sql.exec<{ detail: string }>("EXPLAIN QUERY PLAN SELECT coll, id, rev FROM pdata WHERE acct = ? AND plugin = ? AND deleted = 1 ORDER BY rev LIMIT 1", A, P).toArray();
  assert.ok(plan.some((r) => /USING INDEX pdata_tomb/.test(r.detail)), JSON.stringify(plan));
  assert.equal(s.get(A, P, "notes", "i1"), null, "回收的是 rev 最早的那条");
  assert.ok(s.get(A, P, "items", "i0")?.deleted);
  assert.ok(!("error" in s.put(A, P, C, "over2", 0, {})), "还有一条墓碑可收");
  assert.ok("error" in s.put(A, P, C, "over3", 0, {}), "没有墓碑可收才算满");
});

test("rev 跨集合递增, 回收与清除后不回退", () => {
  const s = new PDataStore(memSql());
  const revs = ["items", "notes", "items", "zz", "notes"].map((c, i) => {
    const r = s.put(A, P, c, `x${i}`, 0, {});
    return "ok" in r ? r.ok.rev : -1;
  });
  assert.deepEqual(revs, [1, 2, 3, 4, 5]);
  s.purge(A, P);
  const after = s.put(A, P, "items", "y", 0, {});
  assert.ok("ok" in after && after.ok.rev === 7, "清除记下 rev 下限 5 与回收线 6, 新写入从 7 起");
});

test("迁移: 旧库的 pdata_seq 没有行数列, 升级时按现有行补上, 清除下限保留", () => {
  const sql = memSql();
  sql.exec("CREATE TABLE pdata (acct TEXT NOT NULL, plugin TEXT NOT NULL, coll TEXT NOT NULL, id TEXT NOT NULL, ver INTEGER NOT NULL, rev INTEGER NOT NULL, updated INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, body TEXT, PRIMARY KEY (acct, plugin, coll, id))");
  sql.exec("CREATE TABLE pdata_seq (acct TEXT NOT NULL, plugin TEXT NOT NULL, rev INTEGER NOT NULL, PRIMARY KEY (acct, plugin))");
  sql.exec("INSERT INTO pdata_seq VALUES (?, ?, 40)", A, P);
  for (let i = 0; i < MAX_PDATA_ROWS; i++) sql.exec("INSERT INTO pdata VALUES (?, ?, ?, ?, 1, ?, 1, 0, '{}')", A, P, C, `r${i}`, 41 + i);
  sql.exec("INSERT INTO pdata VALUES (?, 'b.y', ?, 'only', 1, 3, 1, 0, '{}')", A, C);
  const s = new PDataStore(sql);
  assert.deepEqual(sql.exec("SELECT acct, plugin, rev, n FROM pdata_seq ORDER BY plugin").toArray().map((r) => ({ ...r })), [
    { acct: A, plugin: P, rev: 40, n: MAX_PDATA_ROWS },
    { acct: A, plugin: "b.y", rev: 0, n: 1 },
  ]);
  assert.ok("error" in s.put(A, P, C, "over", 0, {}), "补上的行数让配额照旧生效");
  const r = s.put(A, P, C, "r0", 1, { t: 1 });
  assert.ok("ok" in r && r.ok.rev === 41 + MAX_PDATA_ROWS, "rev 接着旧库的最大值");
  new PDataStore(sql);
  assert.equal(sql.exec<{ n: number }>("SELECT n FROM pdata_seq WHERE plugin = ?", P).one().n, MAX_PDATA_ROWS, "再次唤醒不重复补");
});

test("到点时刻表 pdata_at: 写, 删, 清除, 删号都跟着改; 升级时按已有待办补上", () => {
  const sql = memSql();
  const now = Date.UTC(2027, 0, 1);
  const body = (due: number | null, extra: Record<string, unknown> = {}) => ({ channel: "c", title: "t", state: "open", prio: 2, created: 1, due, remind: 0, ...extra });
  const plain = new PDataStore(sql);
  plain.put(A, TODO_PLUGIN, TODO_COLL, "c:old", 0, body(now + 60 * MIN), now);
  const s = new PDataStore(sql, { [TODO_PLUGIN]: TODO_AT });
  const ats = () => s.due(TODO_PLUGIN, TODO_COLL, 0, Number.MAX_SAFE_INTEGER, 100).map((d) => `${d.acct}/${d.id}@${(d.at - now) / MIN}`);
  assert.deepEqual(ats(), [`${A}/c:old@60`], "升级时补上已有的");
  s.put(A, TODO_PLUGIN, TODO_COLL, "c:a", 0, body(now + 30 * MIN), now);
  s.put(A, TODO_PLUGIN, TODO_COLL, "c:past", 0, body(now - 10 * MIN), now);
  s.put(A, TODO_PLUGIN, TODO_COLL, "c:none", 0, body(null), now);
  s.put("u2", TODO_PLUGIN, TODO_COLL, "c:b", 0, body(now + 90 * MIN), now);
  s.put(A, P, C, "other", 0, { due: now }, now);
  assert.deepEqual(ats(), [`${A}/c:a@30`, `${A}/c:old@60`, `u2/c:b@90`], "写入时就过了的, 没截止的, 别的插件都不记");
  s.put(A, TODO_PLUGIN, TODO_COLL, "c:a", 1, body(now + 30 * MIN, { state: "done" }), now);
  s.remove(A, TODO_PLUGIN, TODO_COLL, "c:old", 1, now);
  assert.deepEqual(ats(), [`u2/c:b@90`], "完成与删除都移出");
  s.put(A, TODO_PLUGIN, TODO_COLL, "c:a", 2, body(now + 45 * MIN), now);
  s.purge("u2", TODO_PLUGIN);
  assert.deepEqual(ats(), [`${A}/c:a@45`], "清除移出这个账号的");
  s.dropAccount(A);
  assert.deepEqual(ats(), []);
  const plan = sql.exec<{ detail: string }>("EXPLAIN QUERY PLAN SELECT acct, id, at FROM pdata_at WHERE plugin = ? AND coll = ? AND at > ? AND at <= ? ORDER BY at, acct, id LIMIT ? OFFSET ?", TODO_PLUGIN, TODO_COLL, 0, 1, 1, 0).toArray();
  assert.ok(plan.some((r) => /USING (COVERING )?INDEX pdata_at_at/.test(r.detail)), JSON.stringify(plan));
});

test("待办提醒排程与到点都不扫 pdata: 别的插件与账号的行再多也不读", async () => {
  const { sql, log } = traced();
  const s = new PDataStore(sql, { [TODO_PLUGIN]: TODO_AT });
  const now = Date.UTC(2027, 0, 1);
  fill(s, 500);
  for (let i = 0; i < 50; i++) s.put(`u${i}`, TODO_PLUGIN, TODO_COLL, `c:t${i}`, 0, { channel: "c", title: "t", state: "open", prio: 2, created: 1, due: now + (i + 1) * MIN, remind: 0 }, now - MIN);
  const kv = new Map<string, unknown>([["todo_remind_last", now - MIN]]);
  let alarm: number | null = null;
  const storage = {
    get: async (k: string) => kv.get(k),
    put: async (k: string, v: unknown) => void kv.set(k, v),
    delete: async (k: string) => kv.delete(k),
    getAlarm: async () => alarm,
    setAlarm: async (t: number) => void (alarm = t),
    deleteAlarm: async () => void (alarm = null),
  } as unknown as DurableObjectStorage;
  const sent: string[] = [];
  const remind = new TodoRemind(s, new Timers(storage), storage, async (d) => void sent.push(d.id), (a) => a !== "u0");
  log.length = 0;
  assert.equal(await remind.plan(), now + 2 * MIN, "u0 停用了, 下一个是 u1 的");
  assert.deepEqual(unbounded(sql, log), []);
  log.length = 0;
  assert.equal(await remind.fire(now + 3 * MIN), 2);
  assert.deepEqual(sent, ["c:t1", "c:t2"]);
  assert.deepEqual(unbounded(sql, log), []);
});
