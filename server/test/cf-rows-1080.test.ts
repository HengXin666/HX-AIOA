import assert from "node:assert/strict";
import { test } from "node:test";
import { CtxStore, type Bridge } from "../src/ctx/store";
import { TaskStore } from "../src/taskstore";
import { setupHxoa } from "../src/hxoa/service";
import { memSql } from "./sql";

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const row = (seq: number, b: Partial<Bridge>): Bridge => ({ gid: "g1", seq, room: "r1", gateway: "gw", mid: `m${seq}`, state: "replied", reason: "", at: NOW - DAY, done: NOW - DAY + 1000, ...b });

// 记下每条语句的查询计划
function planned(base: SqlStorage) {
  const out: { q: string; plan: string[] }[] = [];
  const sql = {
    exec: (q: string, ...b: unknown[]) => {
      if (/^\s*(select|update|delete)/i.test(q)) out.push({ q, plan: base.exec<{ detail: string }>(`EXPLAIN QUERY PLAN ${q}`, ...b).toArray().map((r) => r.detail) });
      return base.exec(q, ...b);
    },
  } as unknown as SqlStorage;
  return { sql, out };
}
const fullScan = (plan: string[], table: string) => plan.some((l) => l === `SCAN ${table}`);

const grantReq = { kind: "local" as const, name: "A", scope: { kind: "room" as const, channel: "r1" }, perms: ["read" as const], ttlMs: 90 * DAY };

test("令牌清理 (#1043): 第一次按老办法扫一次孤儿, 之后只按过期与吊销的 gid 删, 不再 NOT IN 整表扫", async () => {
  const base = memSql();
  const { sql, out } = planned(base);
  const s = new CtxStore(sql);
  const keep = await s.issue("u1", grantReq, NOW - DAY);
  const gone = await s.issue("u1", grantReq, NOW - DAY);
  const old = await s.issue("u1", { ...grantReq, ttlMs: DAY / 2 }, NOW - DAY);
  for (const [i, g] of [keep, gone, old].entries()) {
    s.bridge(row(i + 1, { gid: g.grant.id }));
    s.saveSession(g.grant.id, "r1", { accountId: "a", projectId: "p" });
    s.noteRead(g.grant.id, "t", "r2", "read", "", NOW - DAY);
  }
  s.bridge(row(9, { gid: "orphan-before-deploy" }));
  s.prune(NOW);
  const count = (t: string) => base.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t}`).one().n;
  assert.deepEqual([count("ctx_bridge"), count("ctx_session"), count("ctx_read")], [2, 2, 2], "过期的与孤儿第一次就删掉");
  assert.ok(s.revoke("u1", gone.grant.id));
  assert.deepEqual([count("ctx_bridge"), count("ctx_session")], [2, 2], "吊销当天执行记录还在");
  out.length = 0;
  s.prune(NOW + 1);
  // 转发行 (#1736) 是统计的计数源, 不随吊销删, 照 7 天留存删
  assert.deepEqual([count("ctx_bridge"), count("ctx_session"), count("ctx_read")], [2, 1, 1]);
  const bad = out.filter((o) => /NOT IN/.test(o.q) || ["ctx_bridge", "ctx_session", "ctx_cause", "ctx_read", "ctx_grant"].some((t) => fullScan(o.plan, t)));
  assert.deepEqual(bad.map((o) => `${o.q} => ${o.plan.join(" | ")}`), []);
});

test("执行记录按 (群, seq) 找转发读一行, 不读这个群一周的转发", () => {
  const base = memSql();
  const { sql, out } = planned(base);
  const s = new CtxStore(sql);
  for (let i = 0; i < 50; i++) s.bridge(row(i, { at: NOW - i * 60_000 }));
  out.length = 0;
  assert.equal(s.bridgeAt("r1", 7)?.seq, 7);
  assert.ok(out[0]!.plan.some((l) => l.includes("ctx_bridge_rseq (room=? AND seq=?)")), out[0]!.plan.join("\n"));
});

test("任务列表与 hxoa 接入按索引取, 不整表扫", () => {
  const base = memSql();
  const { sql, out } = planned(base);
  const t = new TaskStore(sql);
  setupHxoa(sql, "owner");
  out.length = 0;
  t.tasks("running", 20);
  t.tasks(null, 20);
  sql.exec("SELECT id FROM p_hengxin666_hxoa_conn WHERE u = ? ORDER BY at", "owner");
  for (const o of out) assert.ok(!fullScan(o.plan, "task") && !fullScan(o.plan, "p_hengxin666_hxoa_conn") && !o.plan.some((l) => l.includes("TEMP B-TREE")), `${o.q}\n${o.plan.join("\n")}`);
});
