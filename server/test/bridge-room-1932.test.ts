import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_BRIDGE_TIMEOUT_MS, CTX_WORK_SHOW_MS } from "@hx-aioa/protocol";
import { BridgeOpen } from "../src/ctx/bridge-open";
import { BridgeVps } from "../src/ctx/bridge-vps";
import { ctxSchema, type Bridge } from "../src/ctx/store-schema";
import { memSql } from "./sql";

// #1932: 冷唤醒算一个群的工作状态 (在线状态帧 → bridgeRoom) 原来整表装全部群: 近 35 分钟落定的 (线上 214 行/次) + 全部群近 7 小时开着的 (297 行/次);
// 改按群只读这个群近一段的行, 结果与顺序同整表装后筛这个群
const NOW = 1_800_000_000_000;
const AT = NOW - CTX_BRIDGE_TIMEOUT_MS - CTX_WORK_SHOW_MS;
const DONE = NOW - CTX_WORK_SHOW_MS;
const ROOMS = 30;

function seed(salt: number, wrap: (sql: SqlStorage) => SqlStorage = (q) => q) {
  const sql = memSql();
  ctxSchema(sql);
  sql.exec("CREATE TABLE ev (seq INTEGER PRIMARY KEY, ts INTEGER NOT NULL)");
  // 7 天, 每分钟一条消息
  const span = 7 * 24 * 60;
  for (let i = 1; i <= span; i++) sql.exec("INSERT INTO ev (seq, ts) VALUES (?, ?)", i, NOW - (span - i) * 60_000);
  let x = salt;
  const rnd = (n: number) => ((x = (x * 1103515245 + 12345) % 2147483648), Math.floor((x / 2147483648) * n));
  const gids = Array.from({ length: 40 }, (_, i) => `ctx_${i}`);
  // 一周的转发 (大多早已落定), 近 1 小时密一些 (线上近 35 分钟落定约 214 行)
  for (let k = 0; k < 3000; k++) {
    const recent = k % 3 === 0;
    const seq = recent ? span - rnd(60) : 1 + rnd(span);
    const at = NOW - (span - seq) * 60_000;
    const open = recent && rnd(4) === 0;
    const state = open ? (["forwarded", "watching", "queued"] as const)[rnd(3)] : (["replied", "failed"] as const)[rnd(2)];
    const done = open ? (state === "watching" ? at + rnd(600_000) : 0) : Math.min(NOW, at + rnd(1_200_000));
    sql.exec("INSERT OR IGNORE INTO ctx_bridge (gid, seq, room, gateway, mid, state, reason, at, done) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", gids[rnd(gids.length)], seq, `r${rnd(ROOMS)}`, "gw", `m${k}`, state, "", at, done);
  }
  const vp = new BridgeVps(wrap(sql), false);
  const fw = sql.exec<Bridge>("SELECT * FROM ctx_bridge WHERE state = 'forwarded' ORDER BY seq DESC LIMIT 30").toArray();
  for (const r of fw) if (rnd(2)) vp.hold([{ ...r, turn: "", live: "" }], r, rnd(2) ? "replied" : "watching", NOW - rnd(1_800_000));
  return { sql: wrap(sql), gids, vp };
}

function counted(sql: SqlStorage): { sql: SqlStorage; rows: () => number } {
  let rows = 0;
  const wrap = { exec: (q: string, ...b: unknown[]) => { const c = sql.exec(q, ...b); const a = c.toArray(); rows += a.length; return { toArray: () => a, one: () => a[0], rowsWritten: c.rowsWritten }; } } as unknown as SqlStorage;
  return { sql: wrap, rows: () => rows };
}

const build = (sql: SqlStorage, gids: string[], vp: BridgeVps) =>
  new BridgeOpen(sql, (r) => vp.over(r), () => vp.heldRows(), () => vp.openRows(gids, NOW), (gid) => vp.openRowsOf(gid, NOW), (room) => vp.roomRows(room, gids, NOW));
const key = (r: Bridge) => `${r.gid}|${r.seq}|${r.state}|${r.done}`;

test("按群读同整表装后筛这个群 (结果与顺序), 之后的写入跟上", () => {
  for (const salt of [3, 7, 11]) {
    const { sql, gids, vp } = seed(salt);
    for (let i = 0; i < ROOMS; i++) {
      const room = `r${i}`;
      const full = build(sql, gids, vp).recent(AT, DONE, NOW).filter((r) => r.room === room);
      const one = build(sql, gids, vp).recentRoom(room, AT, DONE, NOW);
      assert.deepEqual(one.map(key), full.map(key), `salt ${salt} ${room}`);
    }
    // put 跟上: 本群一行落定, 一行新开
    const one = build(sql, gids, vp), full = build(sql, gids, vp);
    one.recentRoom("r1", AT, DONE, NOW), full.recent(AT, DONE, NOW);
    const open = full.recent(AT, DONE, NOW).filter((r) => r.room === "r1" && r.state === "forwarded")[0];
    const rows: Bridge[] = [{ gid: gids[0]!, seq: 99_999, room: "r1", gateway: "gw", mid: "new", state: "forwarded", reason: "", at: NOW, done: 0, turn: "", live: "" }];
    if (open) rows.push({ ...open, state: "replied", done: NOW });
    one.put(rows), full.put(rows);
    assert.deepEqual(one.recentRoom("r1", AT, DONE, NOW).map(key), full.recent(AT, DONE, NOW).filter((r) => r.room === "r1").map(key));
  }
});

test("冷唤醒一个群的工作状态: 按群读远少于整表装 (每小时读行改前改后)", () => {
  let c!: ReturnType<typeof counted>;
  const s = seed(5, (q) => (c ??= counted(q)).sql);
  let at = c.rows();
  build(s.sql, s.gids, s.vp).recent(AT, DONE, NOW);
  const full = c.rows() - at;
  at = c.rows();
  build(s.sql, s.gids, s.vp).recentRoom("r3", AT, DONE, NOW);
  const one = c.rows() - at;
  console.log(`#1932 冷唤醒一个群: 整表装 ${full} 行 / 按群 ${one} 行`);
  assert.ok(one * 5 < full, `按群 ${one} 行 / 整表装 ${full} 行`);
});

test("只问开着的 (在跑回合, 排队, 快照) 不再扫近 35 分钟落定的; 落定的头一次要时才装, 结果同改前", () => {
  let c!: ReturnType<typeof counted>;
  const s = seed(9, (q) => (c ??= counted(q)).sql);
  const bo = build(s.sql, s.gids, s.vp);
  let at = c.rows();
  bo.opens(NOW);
  const opens = c.rows() - at;
  at = c.rows();
  const got = bo.recent(AT, DONE, NOW).map(key);
  const settled = c.rows() - at;
  console.log(`#1932 冷唤醒只问开着的: ${opens} 行 (改前连落定的一起 ${opens + settled} 行)`);
  assert.ok(settled > 0);
  // 同一次装好 (改前的 load) 的结果
  const ref = seed(9);
  assert.deepEqual(got, build(ref.sql, ref.gids, ref.vp).recent(AT, DONE, NOW).map(key));
});
