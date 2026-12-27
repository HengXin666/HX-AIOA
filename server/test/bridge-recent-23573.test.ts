import assert from "node:assert/strict";
import { test } from "node:test";
import { BridgeVps, OPEN_RECENT_SQL, OPEN_WINDOW_MS } from "../src/ctx/bridge-vps";
import { ctxSchema, type Bridge } from "../src/ctx/store-schema";
import { memSql } from "./sql";

// #23573: 叠层下装开着的行改走 (room, seq) 索引, 不再 gid IN (全部令牌) 逐把探 gopen; 结果同改前那条 SQL
const OLD_SQL = "SELECT * FROM ctx_bridge INDEXED BY ctx_bridge_gopen WHERE gid IN (SELECT value FROM json_each(?)) AND seq > ? AND state IN ('forwarded', 'watching', 'queued')";
const NOW = 1_800_000_000_000;
const STATES = ["forwarded", "forwarded", "forwarded", "watching", "queued", "replied", "failed"] as const;

function seed(nGrants: number, nRows: number) {
  const sql = memSql();
  ctxSchema(sql);
  sql.exec("CREATE TABLE ev (seq INTEGER PRIMARY KEY, ts INTEGER NOT NULL)");
  // 一周的消息, 每 10 分钟一条
  const span = 7 * 24 * 6;
  for (let i = 1; i <= span; i++) sql.exec("INSERT INTO ev (seq, ts) VALUES (?, ?)", i, NOW - (span - i) * 600_000);
  let x = 7;
  const rnd = (n: number) => ((x = (x * 1103515245 + 12345) % 2147483648), x % n);
  const gids = Array.from({ length: nGrants }, (_, i) => `ctx_${i}`);
  for (let k = 0; k < nRows; k++) {
    const seq = 1 + rnd(span);
    const b: Bridge = { gid: gids[rnd(Math.min(60, nGrants))], seq, room: ["100008", "100002", "100031"][rnd(3)], gateway: "gw", mid: `m${k}`, state: STATES[rnd(STATES.length)], reason: "", at: NOW - (span - seq) * 600_000, done: 0, turn: "", live: "" };
    sql.exec("INSERT OR IGNORE INTO ctx_bridge (gid, seq, room, gateway, mid, state, reason, at, done) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", b.gid, b.seq, b.room, b.gateway, b.mid, b.state, b.reason, b.at, b.done);
  }
  // 已删的令牌留下的行: 改前 gid 不在令牌里读不到, 改后在内存筛掉
  sql.exec("INSERT INTO ctx_bridge (gid, seq, room, gateway, mid, state, reason, at, done) VALUES ('ctx_gone', ?, '100008', 'gw', 'mz', 'forwarded', '', ?, 0)", span, NOW);
  return { sql, gids };
}

const key = (r: Bridge) => `${r.gid}|${r.seq}`;

test("#23573 叠层下装近一段开着的行: 结果同改前 gid IN 那条", () => {
  const { sql, gids } = seed(880, 1500);
  const vp = new BridgeVps(sql, false);
  const any = sql.exec<Bridge>("SELECT * FROM ctx_bridge WHERE state = 'forwarded' LIMIT 1").one();
  vp.hold([any], any, "replied", NOW);
  const got = vp.openRows(gids, NOW)!;
  const floor = sql.exec<{ s: number }>("SELECT max(seq) AS s FROM ev WHERE ts < ?", NOW - OPEN_WINDOW_MS).one().s;
  const old = sql.exec<Bridge>(OLD_SQL, JSON.stringify(gids), floor).toArray();
  assert.ok(old.length > 10, `窗口里要有开着的行, 实际 ${old.length}`);
  assert.deepEqual(got.map(key).sort(), old.map(key).sort());
  assert.ok(!got.some((r) => r.gid === "ctx_gone"));
});

test("#23573/#1925 新 SQL 走开着的行按 seq 的范围, 不枚举群, 不扫 gopen 也不按令牌逐个探", () => {
  const { sql } = seed(10, 50);
  const plan = sql.exec<{ detail: string }>(`EXPLAIN QUERY PLAN ${OPEN_RECENT_SQL}`, 0).toArray().map((r) => r.detail);
  assert.ok(plan.some((d) => /SEARCH ctx_bridge USING INDEX ctx_bridge_oseq \(seq>\?\)/.test(d)), plan.join("\n"));
  assert.ok(!plan.some((d) => /gopen|json_each|rseq|RECURSIVE|SCAN/.test(d)), plan.join("\n"));
});

test("#23573 没有叠层时照改前整读 (返回 null)", () => {
  const { sql, gids } = seed(5, 20);
  assert.equal(new BridgeVps(sql, false).openRows(gids, NOW), null);
});
