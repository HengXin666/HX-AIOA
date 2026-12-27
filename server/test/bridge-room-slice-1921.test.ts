import assert from "node:assert/strict";
import { test } from "node:test";
import { BridgeOpen } from "../src/ctx/bridge-open";
import { BridgeVps } from "../src/ctx/bridge-vps";
import { ctxSchema, type Bridge } from "../src/ctx/store-schema";
import { memSql } from "./sql";

// #1921: 一个群的工作状态 (recentRoom) 与一把令牌的最近一回合 (ofGid) 在整表没装时只读这个群 / 这把令牌近 OPEN_WINDOW 的行; 结果同整表装后筛
const NOW = 1_800_000_000_000;
const STATES = ["forwarded", "forwarded", "forwarded", "watching", "queued", "replied", "failed"] as const;
const H = 3_600_000;

function seed(nGrants: number, nRows: number, salt: number) {
  const sql = memSql();
  ctxSchema(sql);
  sql.exec("CREATE TABLE ev (seq INTEGER PRIMARY KEY, ts INTEGER NOT NULL)");
  const span = 7 * 24 * 6;
  for (let i = 1; i <= span; i++) sql.exec("INSERT INTO ev (seq, ts) VALUES (?, ?)", i, NOW - (span - i) * 600_000);
  let x = salt;
  // 32 位整数乘 (Math.imul): 浮点乘会丢低位, 低位恒为 0
  const rnd = (n: number) => ((x = (Math.imul(x, 1103515245) + 12345) >>> 0), (x >>> 8) % n);
  const gids = Array.from({ length: nGrants }, (_, i) => `ctx_${i}`);
  for (let k = 0; k < nRows; k++) {
    const seq = 1 + rnd(span);
    const at = NOW - (span - seq) * 600_000;
    const state = STATES[rnd(STATES.length)];
    // 落定的 done 在转发之后 (超时 / 回调), 不超过 6 小时, 也不晚于现在
    const done = state === "queued" ? 0 : rnd(3) ? Math.min(NOW, at + rnd(6 * H)) : 0;
    sql.exec("INSERT OR IGNORE INTO ctx_bridge (gid, seq, room, gateway, mid, state, reason, at, done) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", gids[rnd(nGrants)], seq, `1000${rnd(12)}`, "gw", `m${k}`, state, "", at, done);
  }
  return { sql, gids, rnd };
}

function build(sql: SqlStorage, gids: string[], vp: BridgeVps) {
  const has = new Set(gids.slice(0, -3)); // 末几把当作已吊销 (不在令牌表), 同整表装的 openRows 只认在的
  return new BridgeOpen(sql, (r) => vp.over(r), () => vp.heldRows(), () => vp.openRows([...has], NOW), (gid) => vp.openRowsOf(gid, NOW), (by, key) => vp.sliceRows(by, key, (g) => has.has(g), NOW));
}

const key = (r: Bridge) => `${r.gid}|${r.seq}|${r.state}|${r.done}`;
const sorted = (rows: Bridge[]) => rows.map(key).sort();

function overlay(sql: SqlStorage, vp: BridgeVps, rnd: (n: number) => number, n: number) {
  const fw = sql.exec<Bridge>("SELECT * FROM ctx_bridge WHERE state = 'forwarded' ORDER BY seq DESC LIMIT ?", n).toArray();
  for (const r of fw) if (rnd(2)) vp.hold([{ ...r, turn: "", live: "" }], r, rnd(2) ? "replied" : "watching", NOW - rnd(1_800_000));
}

const WINDOWS = [[NOW - 33 * 60_000, NOW - 2 * 60_000], [NOW - 3 * H, NOW - H], [NOW - 20 * 60_000, NOW - 20 * 60_000]] as const;

test("一个群的工作状态只读本群, 同整表装后按群筛", () => {
  for (const salt of [3, 7, 11, 19, 23]) {
    const { sql, gids, rnd } = seed(60, 1500, salt);
    const vp = new BridgeVps(sql, false);
    overlay(sql, vp, rnd, 60);
    const rooms = [...new Set(sql.exec<{ room: string }>("SELECT room FROM ctx_bridge").toArray().map((r) => r.room))];
    for (const room of rooms) for (const [at, done] of WINDOWS) {
      const full = build(sql, gids, vp).recent(at, done, NOW).filter((r) => r.room === room);
      const one = build(sql, gids, vp).recentRoom(room, at, done, NOW);
      assert.deepEqual(one.map(key).sort(), sorted(full), `salt ${salt} room ${room}`);
      // 按 at 排的顺序也一样 (同 at 的几行之间不比)
      assert.deepEqual(one.map((r) => r.at), full.map((r) => r.at), `salt ${salt} room ${room} 顺序`);
    }
  }
});

test("一把令牌的最近一回合只读这把令牌, 同整表装后筛", () => {
  for (const salt of [5, 13, 29]) {
    const { sql, gids, rnd } = seed(40, 1200, salt);
    const vp = new BridgeVps(sql, false);
    overlay(sql, vp, rnd, 50);
    for (const gid of gids) for (const since of [NOW - 10 * 60_000, NOW - H]) {
      const full = build(sql, gids, vp).ofGid(gid, since, NOW);
      const one = build(sql, gids, vp).ofGid(gid, since, NOW);
      const loaded = build(sql, gids, vp);
      loaded.opens(NOW);
      const ref = loaded.ofGid(gid, since, NOW);
      assert.equal(one === null, ref === null, `salt ${salt} ${gid} null`);
      assert.deepEqual(sorted(one ?? []), sorted(ref ?? []), `salt ${salt} ${gid}`);
      void full;
    }
  }
});

test("没有叠层时照改前整表装 (结果不变)", () => {
  const { sql, gids } = seed(30, 600, 17);
  const vp = new BridgeVps(sql, false);
  for (const [at, done] of WINDOWS) {
    const full = build(sql, gids, vp).recent(at, done, NOW).filter((r) => r.room === "10003");
    assert.deepEqual(build(sql, gids, vp).recentRoom("10003", at, done, NOW).map(key), full.map(key));
  }
});

function counted(sql: SqlStorage): { sql: SqlStorage; rows: () => number } {
  let rows = 0;
  const wrap = { exec: (q: string, ...b: unknown[]) => { const c = sql.exec(q, ...b); const a = c.toArray(); rows += a.length; return { toArray: () => a, one: () => a[0], rowsWritten: c.rowsWritten }; } } as unknown as SqlStorage;
  return { sql: wrap, rows: () => rows };
}

test("冷实例只取一个群的工作状态, 读行远少于整表装", () => {
  const s = seed(200, 4000, 31);
  const c = counted(s.sql);
  const vp = new BridgeVps(c.sql, false);
  overlay(s.sql, vp, s.rnd, 40);
  const [at, done] = WINDOWS[0];
  let base = c.rows();
  build(c.sql, s.gids, vp).recentRoom("10005", at, done, NOW);
  const oneRows = c.rows() - base;
  base = c.rows();
  build(c.sql, s.gids, vp).recent(at, done, NOW);
  const fullRows = c.rows() - base;
  console.log(`一个群 ${oneRows} 行 / 整表装 ${fullRows} 行`);
  assert.ok(oneRows * 3 < fullRows, `一个群 ${oneRows} 行 / 整表装 ${fullRows} 行`);
});
