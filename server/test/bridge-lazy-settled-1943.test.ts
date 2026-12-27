import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_BRIDGE_TIMEOUT_MS, CTX_WORK_SHOW_MS } from "@hx-aioa/protocol";
import { BridgeOpen } from "../src/ctx/bridge-open";
import { BridgeVps } from "../src/ctx/bridge-vps";
import { ctxSchema, type Bridge } from "../src/ctx/store-schema";
import { memSql } from "./sql";

// #1943 二: 边缘的底没到手时 (线上冷唤醒照旧每次整读近 35 分钟落定的, 一次请求 2 遍 427 行) 不再为只问开着的 (在跑回合, 排队, 快照) 整扫落定的;
// 在线状态帧只问一个群就只读这个群近一段; 结果与顺序同改前整份装后筛
const NOW = 1_800_000_000_000;
const AT = NOW - CTX_BRIDGE_TIMEOUT_MS - CTX_WORK_SHOW_MS;
const DONE = NOW - CTX_WORK_SHOW_MS;
const ROOMS = 30;

function counted(sql: SqlStorage): { sql: SqlStorage; rows: (re?: RegExp) => number; reset: () => void } {
  let log: { q: string; n: number }[] = [];
  const wrap = { exec: (q: string, ...b: unknown[]) => { const c = sql.exec(q, ...(b as never[])); const a = c.toArray(); log.push({ q, n: a.length }); return { toArray: () => a, one: () => a[0], rowsWritten: c.rowsWritten }; } } as unknown as SqlStorage;
  return { sql: wrap, rows: (re) => log.filter((x) => !re || re.test(x.q)).reduce((s, x) => s + x.n, 0), reset: () => void (log = []) };
}

function seed(salt: number) {
  const raw = memSql();
  ctxSchema(raw);
  raw.exec("CREATE TABLE ev (seq INTEGER PRIMARY KEY, ts INTEGER NOT NULL)");
  const span = 7 * 24 * 60;
  for (let i = 1; i <= span; i++) raw.exec("INSERT INTO ev (seq, ts) VALUES (?, ?)", i, NOW - (span - i) * 60_000);
  let x = salt;
  const rnd = (n: number) => ((x = (x * 1103515245 + 12345) % 2147483648), Math.floor((x / 2147483648) * n));
  const gids = Array.from({ length: 40 }, (_, i) => `ctx_${i}`);
  // 一周的转发, 近 1 小时密 (线上近 35 分钟落定约 213 行)
  for (let k = 0; k < 3000; k++) {
    const recent = k % 3 === 0;
    const seq = recent ? span - rnd(60) : 1 + rnd(span);
    const at = NOW - (span - seq) * 60_000;
    const open = recent && rnd(4) === 0;
    const state = open ? (["forwarded", "watching", "queued"] as const)[rnd(3)] : (["replied", "failed"] as const)[rnd(2)];
    const done = open ? (state === "watching" ? at + rnd(600_000) : 0) : Math.min(NOW, at + rnd(1_200_000));
    raw.exec("INSERT OR IGNORE INTO ctx_bridge (gid, seq, room, gateway, mid, state, reason, at, done) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", gids[rnd(gids.length)], seq, `r${rnd(ROOMS)}`, "gw", `m${k}`, state, "", at, done);
  }
  const c = counted(raw);
  const vp = new BridgeVps(c.sql, false);
  for (const r of raw.exec<Bridge>("SELECT * FROM ctx_bridge WHERE state = 'forwarded' ORDER BY seq DESC LIMIT 30").toArray()) if (rnd(2)) vp.hold([{ ...r, turn: "", live: "" }], r, rnd(2) ? "replied" : "watching", NOW - rnd(1_800_000));
  const build = () => new BridgeOpen(c.sql, (r) => vp.over(r), () => vp.heldRows(), () => vp.openRows(gids, NOW), (gid) => vp.openRowsOf(gid, NOW), (floor) => vp.openSince(gids, floor), (room) => vp.roomRows(room, gids, NOW));
  return { c, build };
}

const key = (r: Bridge) => `${r.gid}|${r.seq}|${r.state}|${r.done}`;

test("按群读同整份装后筛这个群 (结果与顺序); 先只装开着的再要落定的, 同一次装好", () => {
  for (const salt of [3, 7, 11]) {
    const { build } = seed(salt);
    const ref = build();
    const full = (room: string) => ref.recent(AT, DONE, NOW).filter((r) => r.room === room).map(key);
    for (let i = 0; i < ROOMS; i++) assert.deepEqual(build().recentRoom(`r${i}`, AT, DONE, NOW).map(key), full(`r${i}`), `salt ${salt} r${i}`);
    const lazy = build();
    lazy.opens(NOW);
    assert.deepEqual(lazy.recent(AT, DONE, NOW).map(key), ref.recent(AT, DONE, NOW).map(key), `salt ${salt} 先开着的后落定的`);
    // put 跟上
    const one = build(), all = build();
    one.recentRoom("r1", AT, DONE, NOW), all.recent(AT, DONE, NOW);
    const o = all.recent(AT, DONE, NOW).find((r) => r.room === "r1" && r.state === "forwarded");
    const rows: Bridge[] = [{ gid: "ctx_0", seq: 99_999, room: "r1", gateway: "gw", mid: "new", state: "forwarded", reason: "", at: NOW, done: 0, turn: "", live: "" }];
    if (o) rows.push({ ...o, state: "replied", done: NOW });
    one.put(rows), all.put(rows);
    assert.deepEqual(one.recentRoom("r1", AT, DONE, NOW).map(key), all.recent(AT, DONE, NOW).filter((r) => r.room === "r1").map(key));
  }
});

test("冷唤醒读行: 只问开着的不扫落定的; 一个群的工作状态只读这个群 (改前改后)", () => {
  const { c, build } = seed(5);
  c.reset();
  build().opens(NOW);
  const opensSettled = c.rows(/ctx_bridge_settled/), opensAll = c.rows();
  c.reset();
  build().recent(AT, DONE, NOW);
  const before = c.rows();
  c.reset();
  build().recentRoom("r3", AT, DONE, NOW);
  const room = c.rows();
  console.log(`#1943 冷唤醒: 只问开着的 ${opensAll} 行 (落定的 ${opensSettled}); 一个群工作状态 改前整份 ${before} 行 → 按群 ${room} 行`);
  assert.equal(opensSettled, 0);
  assert.ok(room * 4 < before, `${room} / ${before}`);
});

test("拉回叠层重装 (memReset) 后落定的不再整读第二遍; 期间的写入跟上, 结果同重新整读 (#1943 三)", () => {
  const { c, build } = seed(13);
  const bo = build();
  bo.recent(AT, DONE, NOW);
  bo.reset(true);
  const w: Bridge = { gid: "ctx_1", seq: 99_998, room: "r2", gateway: "gw", mid: "x", state: "replied", reason: "", at: NOW - 60_000, done: NOW - 1_000, turn: "", live: "" };
  c.sql.exec("INSERT INTO ctx_bridge (gid, seq, room, gateway, mid, state, reason, at, done) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", w.gid, w.seq, w.room, w.gateway, w.mid, w.state, w.reason, w.at, w.done);
  bo.put([w]);
  c.reset();
  const got = bo.recent(AT, DONE, NOW).map(key);
  assert.equal(c.rows(/ctx_bridge_settled/), 0, "重装不再读 ctx_bridge_settled");
  const fresh = build();
  const want = fresh.recent(AT, DONE, NOW).map(key).sort();
  assert.deepEqual([...got].sort(), want);
});
