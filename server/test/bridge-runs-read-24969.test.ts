import assert from "node:assert/strict";
import { test } from "node:test";
import { CLOUD_AGENT_RUN_LIMIT, CLOUD_AGENT_RUN_WINDOW_MS } from "@hx-aioa/protocol";
import { CtxStore } from "../src/ctx/store";
import { memSql } from "./sql";

// #24969 GET cloud-agent/gateways/{id}/runs 的桥接转发读 (bridgesOn): 线上 21 时 49 次查询读 104,063 行只返回 2,450 行 (每次 2,124 行, 返回 50)。
// 读行口径: 计划里有 "TEMP B-TREE FOR ORDER BY" 时 SQLite 要把索引区间 (这个网关有 mid 的全部转发) 读完再排序, 读行 = 区间行数;
// 没有时倒着读到 LIMIT 就停, 读行 = 返回行数。种子按线上: 一周保留, 网关每天约 303 条有 mid 的转发 (一周 2,121 条, 线上 2,124), 另有别的网关与占坑空 mid 行
const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const PER_DAY = 303;
const OLD_SQL = "SELECT * FROM ctx_bridge INDEXED BY ctx_bridge_mid2 WHERE gateway = ? AND mid != '' AND at >= ? ORDER BY at DESC LIMIT ?";
const NEW_SQL = "SELECT * FROM ctx_bridge INDEXED BY ctx_bridge_gat WHERE gateway = ? AND mid != '' AND at >= ? ORDER BY at DESC LIMIT ?";

function seeded(perDay = PER_DAY) {
  const sql = memSql();
  const store = new CtxStore(sql);
  let seq = 0;
  const put = (gateway: string, mid: string, at: number) => sql.exec("INSERT INTO ctx_bridge (gid, seq, room, gateway, mid, state, reason, at, done) VALUES (?, ?, 'r', ?, ?, 'replied', '', ?, ?)", `g${seq % 3}`, ++seq, gateway, mid, at, at + 1);
  for (let i = 0; i < perDay * 7; i++) {
    const at = NOW - 7 * DAY + Math.floor(((i + 0.5) * 7 * DAY) / (perDay * 7));
    put("gw", `m${i}`, at);
    put("other", `o${i}`, at);
    if (i % 10 === 0) put("gw", "", at);
  }
  return { sql, store };
}

const plan = (sql: SqlStorage, q: string, ...b: unknown[]) => sql.exec<{ detail: string }>(`EXPLAIN QUERY PLAN ${q}`, ...b).toArray().map((x) => x.detail).join(" | ");
const args = (now = NOW) => ["gw", now - CLOUD_AGENT_RUN_WINDOW_MS, CLOUD_AGENT_RUN_LIMIT] as const;

function rowsRead(sql: SqlStorage, q: string): { read: number; returned: number } {
  const returned = sql.exec(q, ...args()).toArray().length;
  if (!/TEMP B-TREE FOR ORDER BY/.test(plan(sql, q, ...args()))) return { read: returned, returned };
  return { read: sql.exec<{ n: number }>("SELECT count(*) AS n FROM ctx_bridge WHERE gateway = 'gw' AND mid != ''").toArray()[0]!.n, returned };
}

test("发送列表走 (gateway, at) 部分索引, 倒着读到条数就停, 不再排序", () => {
  const { sql } = seeded();
  const p = plan(sql, NEW_SQL, ...args());
  assert.match(p, /USING INDEX ctx_bridge_gat/);
  assert.doesNotMatch(p, /TEMP B-TREE/);
  assert.match(plan(sql, OLD_SQL, ...args()), /TEMP B-TREE FOR ORDER BY/, "改前要整段排序");
  assert.match(sql.exec<{ sql: string }>("SELECT sql FROM sqlite_master WHERE name = 'ctx_bridge_gat'").toArray()[0]!.sql, /WHERE mid != ''/, "占坑的空 mid 行不进索引, 占坑不多写");
});

test("bridgesOn 结果与改前逐行一致 (同窗口, 同条数, 新的在前), 窗口里不够 50 条也一致", () => {
  for (const perDay of [PER_DAY, 20, 0]) {
    const { sql, store } = seeded(perDay);
    const old = sql.exec(OLD_SQL, ...args()).toArray();
    assert.deepEqual(store.bridgesOn(...args()).map((b) => [b.gid, b.seq, b.at, b.mid]), old.map((r) => [r.gid, r.seq, r.at, r.mid]), `每天 ${perDay} 条`);
  }
});

test("每次读行压到改前两成以内 (线上每次约 2,124 行 → 50 行), 打印满载数字", () => {
  const { sql } = seeded();
  const before = rowsRead(sql, OLD_SQL);
  const after = rowsRead(sql, NEW_SQL);
  assert.equal(before.read, 2_121);
  assert.equal(after.read, CLOUD_AGENT_RUN_LIMIT);
  assert.ok(after.read <= before.read * 0.2);
  // 满载: 网关 8 路并行回合各 3 分钟一回合 (一周 26,880 条), 两个 Web 窗口各 3 秒一刷 (RUNS_GAP_MS 门限触顶) 一天 57,600 次
  const full = seeded(8 * 480);
  const fb = rowsRead(full.sql, OLD_SQL);
  const fa = rowsRead(full.sql, NEW_SQL);
  const CALLS = { prod: 45 * 24, full: 2 * 28_800 };
  console.log(`CF_RUNS_24969 ${JSON.stringify({ perCall: { before: before.read, after: after.read }, prodDay: { calls: CALLS.prod, before: before.read * CALLS.prod, after: after.read * CALLS.prod }, fullDay: { rows7d: fb.read, calls: CALLS.full, before: fb.read * CALLS.full, after: fa.read * CALLS.full } })}`);
  assert.equal(fa.read, CLOUD_AGENT_RUN_LIMIT);
});
