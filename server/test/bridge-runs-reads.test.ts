import assert from "node:assert/strict";
import { test } from "node:test";
import { CtxStore } from "../src/ctx/store";
import { memSql } from "./sql";

// 发送列表按网关取最近一天的转发: 按 (gateway, at) 倒着读到条数上限就停, 不再把这个网关一周的转发全读出来排序; 结果与改前一致
const NOW = 1_800_000_000_000;
const DAY = 86_400_000;
const Q = "SELECT * FROM ctx_bridge INDEXED BY ctx_bridge_gat WHERE gateway = ? AND mid != '' AND at >= ? ORDER BY at DESC LIMIT ?";
const OLD = "SELECT gid, seq FROM ctx_bridge WHERE gateway = ? AND mid != '' AND at >= ? ORDER BY at DESC, gid, seq";

test("发送列表的转发查询走 (gateway, at) 索引, 不建临时排序", () => {
  const sql = memSql();
  new CtxStore(sql);
  const plan = sql.exec<{ detail: string }>(`EXPLAIN QUERY PLAN ${Q}`, "gw", NOW - DAY, 50).toArray().map((x) => x.detail).join(" | ");
  assert.match(plan, /USING INDEX ctx_bridge_gat \(gateway=\? AND at>\?\)/);
  assert.doesNotMatch(plan, /TEMP B-TREE/);
});

test("一周两千多条转发里取最近一天前 50 条: 新的在前, 空 mid 与别的网关不进, 与改前整表排序一致", () => {
  const sql = memSql();
  const s = new CtxStore(sql);
  for (let i = 0; i < 2124; i++) s.bridge({ gid: `g${i % 5}`, seq: i, room: "r", gateway: "gw", mid: i % 17 === 0 ? "" : `m${i}`, state: "replied", reason: "", at: NOW - Math.floor((7 * DAY * i) / 2124), done: 0 });
  for (let i = 0; i < 300; i++) s.bridge({ gid: "h", seq: 10_000 + i, room: "r", gateway: "gw2", mid: `x${i}`, state: "replied", reason: "", at: NOW - i * 1000, done: 0 });
  for (const limit of [10, 50, 1000]) {
    const got = s.bridgesOn("gw", NOW - DAY, limit).map((b) => `${b.gid}:${b.seq}`);
    const want = sql.exec<{ gid: string; seq: number }>(OLD, "gw", NOW - DAY).toArray().slice(0, limit).map((b) => `${b.gid}:${b.seq}`);
    assert.deepEqual(got, want, `limit ${limit}`);
  }
});
