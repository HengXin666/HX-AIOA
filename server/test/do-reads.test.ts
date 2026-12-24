import assert from "node:assert/strict";
import { test } from "node:test";
import type { HxoaTokenEvent } from "@hx-aioa/protocol";
import { Directory } from "../src/accounts/directory";
import { TREND_KEEP_MS, TrendStore } from "../src/github/trend";
import type { TrendRow } from "../src/github/trend-fetch";
import { AUDIT_KEEP, AUDIT_TRIM, PushStore } from "../src/hxoa/push-store";
import { SchemaVer } from "../src/schema-ver";
import { memSql } from "./sql";

// #1174 DO 读热点治理: 行为不变, 只是读得少

const ev = (i: number): HxoaTokenEvent => ({ at: 1_000 + i, event: "connected", token: { id: `t${i}`, label: "x", workspace: "w" } }) as unknown as HxoaTokenEvent;

test("审计: 截断摊薄后每条接入仍至少留 AUDIT_KEEP 条, 不会无限长, 重放不重记 (#1174)", () => {
  const sql = memSql();
  const s = new PushStore(sql);
  const total = AUDIT_KEEP + 40 * AUDIT_TRIM;
  for (let i = 0; i < total; i++) {
    assert.equal(s.audit("c1", "u", ev(i), i), true);
    if (i % 3 === 0) s.audit("c2", "u", ev(i), i);
  }
  assert.equal(s.audit("c1", "u", ev(total - 1), 0), false);
  const n = (c: string) => (sql.exec("SELECT COUNT(*) AS n FROM hxoa_push_audit WHERE conn = ?", c).toArray()[0] as { n: number }).n;
  // 两条接入交替写也都会被截断; 随机摊薄, 超过 10 倍期望的概率可以忽略
  for (const c of ["c1", "c2"]) assert.ok(n(c) >= Math.min(AUDIT_KEEP, c === "c1" ? total : Math.ceil(total / 3)) && n(c) <= AUDIT_KEEP + 10 * AUDIT_TRIM, `${c} 留了 ${n(c)}`);
  const { events } = s.events("c1", 3);
  assert.deepEqual(events.map((e) => e.tok), [`t${total - 1}`, `t${total - 2}`, `t${total - 3}`]);
  const plan = JSON.stringify(sql.exec("EXPLAIN QUERY PLAN SELECT id FROM hxoa_push_audit WHERE conn = ? ORDER BY id DESC LIMIT 1 OFFSET 500", "c1").toArray());
  assert.match(plan, /hxoa_push_audit_conn/);
  assert.doesNotMatch(plan, /TEMP B-TREE/);
});

test("账号目录: 用户读走内存, 改名, 改密码, 删号后立刻读到新值 (#1174)", () => {
  const sql = memSql();
  const d = new Directory(sql);
  const a = d.createUser("Alice", "A", "owner", "active", "p1");
  const b = d.createUser("bob", "B", "member", "active", "p2");
  assert.equal(d.find("ALICE")?.id, a.id);
  assert.equal(d.find(b.id)?.name, "bob");
  assert.equal(d.withPass("BOB")?.pass, "p2");
  assert.equal(d.owner()?.id, a.id);
  const got = d.user(b.id)!;
  got.display = "改了也不影响副本";
  assert.equal(d.user(b.id)?.display, "B");
  d.saveUser({ ...b, display: "Bob" });
  assert.equal(d.user(b.id)?.display, "Bob");
  d.setPass(b.id, "p3");
  assert.equal(d.passOf(b.id), "p3");
  d.deleteUser(b.id);
  assert.equal(d.user(b.id), null);
  assert.deepEqual(d.users().map((u) => u.id), [a.id]);
  // 内存副本只在第一次读或写后重读: 绕过 Directory 直接改库读不到 (只有 Directory 写这张表)
  sql.exec("UPDATE acct_user SET pass = 'x'");
  assert.equal(d.passOf(a.id), "p1");
});

const NOW = Date.parse("2026-12-24T00:00:00Z");
const row = (k: string, kind: TrendRow["kind"], ts: number, v = 1): TrendRow => ({ k, kind, ts, body: { v } }) as unknown as TrendRow;

test("走势表增量: 没变不写, 过期删, 整份重拿时没出现的 star / 新建仓库删, 足迹按时间取 (#1174)", () => {
  const sql = memSql();
  const s = new TrendStore(sql);
  const old = NOW - TREND_KEEP_MS - 1;
  const first = [row("c1", "commit" as TrendRow["kind"], NOW - 1000), row("c2", "commit" as TrendRow["kind"], NOW - 2000), row("s1", "star", old), row("s2", "star", NOW - 5), row("r1", "repo", NOW - 9), row("x", "commit" as TrendRow["kind"], old)];
  assert.equal(s.put(first, true, NOW), 5);
  assert.equal(s.put(first, true, NOW), 0);
  assert.equal(s.put([row("c1", "commit" as TrendRow["kind"], NOW - 1000, 2), row("s2", "star", NOW - 5), row("r1", "repo", NOW - 9)], true, NOW), 2);
  assert.deepEqual(s.since(0).map((r) => r.k).sort(), ["c1", "c2", "r1", "s2"]);
  assert.deepEqual(s.since(0).find((r) => r.k === "c1")?.body, { v: 2 });
  assert.equal(s.put([], false, NOW + TREND_KEEP_MS), 2);
  assert.deepEqual(s.footprints("star").map((r) => r.k), ["s2"]);
  assert.deepEqual(s.footprints("repo").map((r) => r.k), ["r1"]);
  const plan = (q: string) => JSON.stringify(sql.exec(`EXPLAIN QUERY PLAN ${q}`).toArray());
  assert.match(plan("SELECT k, kind FROM gh_trend WHERE kind IN ('repo', 'star')"), /gh_trend_kept/);
  assert.match(plan("SELECT k FROM gh_trend WHERE ts >= 5"), /gh_trend_ts/);
});

test("schema_ver: 判列结果存一行, 新实例不再查库; ALTER / DROP / 真建表后重新查 (#1174)", () => {
  const sql = memSql();
  let hits = 0;
  const raw: SqlStorage["exec"] = ((q: string, ...b: SqlStorageValue[]) => {
    if (/pragma_table_info/.test(q)) hits++;
    return sql.exec(q, ...b);
  }) as SqlStorage["exec"];
  const cols = (v: SchemaVer, t: string) => v.exec(raw, `SELECT name FROM pragma_table_info('${t}')`, []).toArray().map((r) => r.name);
  sql.exec("CREATE TABLE a (x TEXT)");
  const v1 = new SchemaVer(sql);
  assert.deepEqual(cols(v1, "a"), ["x"]);
  assert.deepEqual(cols(v1, "a"), ["x"]);
  assert.equal(v1.exec(raw, "SELECT 1 FROM pragma_table_info(?) LIMIT 1", ["nope"]).toArray().length, 0);
  assert.equal(hits, 2);
  // 新唤醒: 读 schema_ver 那一行就够
  const v2 = new SchemaVer(sql);
  assert.deepEqual(cols(v2, "a"), ["x"]);
  assert.equal(v2.exec(raw, "SELECT 1 FROM pragma_table_info(?) LIMIT 1", ["nope"]).toArray().length, 0);
  assert.equal(hits, 2);
  v2.exec(raw, "CREATE TABLE IF NOT EXISTS a (x TEXT)", []);
  assert.deepEqual(cols(v2, "a"), ["x"]);
  assert.equal(hits, 2);
  v2.exec(raw, "ALTER TABLE a ADD COLUMN y TEXT", []);
  assert.deepEqual(cols(v2, "a"), ["x", "y"]);
  assert.equal(hits, 3);
  assert.deepEqual(cols(new SchemaVer(sql), "a"), ["x", "y"]);
  v2.exec(raw, "DROP TABLE a", []);
  assert.deepEqual(cols(v2, "a"), []);
  assert.equal(hits, 4);
});
