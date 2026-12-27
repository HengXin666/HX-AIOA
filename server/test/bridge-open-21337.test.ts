import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_BRIDGE_TIMEOUT_MS, CTX_WORK_SHOW_MS } from "@hx-aioa/protocol";
import { CtxStore, type Bridge, type BridgeState } from "../src/ctx/store";
import { memSql } from "./sql";

// #21337 P6: 开着的与刚落定的转发行常驻内存; 工作状态, 排队, 坑位, 回调按 mid 找不再读表, 结果与改前的 SQL 逐条一致; 按群开着的部分索引删掉
const MIN = 60_000;
const NOW = 1_800_000_000_000;
const OPEN = "state IN ('forwarded', 'watching', 'queued')";
const SETTLED = "state IN ('replied', 'failed')";

// 改前 bridgeRoom 的原句 (开着的部分不再钉索引, 结果相同)
const oldRoom = (sql: SqlStorage, room: string, at: number, done: number) =>
  sql.exec<Bridge>(
    `SELECT * FROM (SELECT * FROM ctx_bridge WHERE room = ? AND ${OPEN} AND (at > ? OR done > ? OR (state IN ('watching', 'forwarded') AND done > ?) OR state = 'queued')
     UNION ALL SELECT * FROM ctx_bridge WHERE ${SETTLED} AND done > ? AND room = ? AND (at > ? OR done > ?)) ORDER BY at`,
    room, at, done, at, Math.min(at, done), room, at, done,
  ).toArray();
const oldOpen = (sql: SqlStorage) => sql.exec<Bridge>(`SELECT * FROM ctx_bridge WHERE ${OPEN} ORDER BY at, seq`).toArray();
const oldQueued = (sql: SqlStorage, gid: string) => sql.exec<Bridge>(`SELECT * FROM ctx_bridge WHERE gid = ? AND ${OPEN} AND state = 'queued' ORDER BY at, seq`, gid).toArray();
// 盯梢中的 done 由内存 (#1350) 盖上更晚的, 对拍只比库里的列里不被盖的
const key = (rows: Bridge[]) => rows.map((r) => `${r.gid}|${r.seq}|${r.state}|${r.state === "watching" ? "" : r.done}|${r.turn ?? ""}|${r.at}`).sort();

function rng(seed: number) {
  let s = seed;
  return () => ((s = (s * 1103515245 + 12345) % 2 ** 31), s / 2 ** 31);
}

test("随机一串转发, 回调落定, 续等, 盯梢, 结束, 清理: 内存读的结果与改前的 SQL 逐条一致, 换实例 (从库里装) 也一致", () => {
  const sql = memSql();
  const s = new CtxStore(sql);
  const r = rng(7);
  const gids = ["g1", "g2", "g3"];
  const rooms = ["r1", "r2"];
  let t = NOW - 40 * MIN;
  for (let i = 0; i < 400; i++) {
    t += Math.floor(r() * 20_000);
    const gid = gids[Math.floor(r() * 3)]!;
    const room = rooms[Math.floor(r() * 2)]!;
    const op = r();
    const open = s.openTurns().filter((b) => b.gid === gid);
    const pick = open[Math.floor(r() * open.length)];
    if (op < 0.35 || !pick) {
      const state: BridgeState = r() < 0.2 ? "queued" : "forwarded";
      s.bridge({ gid, seq: i, room, gateway: "gw", mid: state === "queued" ? "" : `m${i}`, state, reason: "", at: t, done: 0 });
    } else if (op < 0.55 && pick.state === "forwarded") s.bridgeDone(pick, r() < 0.8 ? "watching" : "failed", "", t);
    else if (op < 0.65) s.bridgeAlive(pick, t);
    else if (op < 0.8 && pick.state === "watching") s.bridgeSeen(pick, t + 11 * MIN);
    else if (op < 0.95 && pick.state === "watching") s.bridgeEnd(pick, t);
    else s.prune(t);
    const at = t - CTX_BRIDGE_TIMEOUT_MS - CTX_WORK_SHOW_MS, done = t - CTX_WORK_SHOW_MS;
    for (const room2 of rooms) assert.deepEqual(key(s.bridgeRoom(room2, at, done)), key(oldRoom(sql, room2, at, done)), `第 ${i} 步 ${room2}`);
    assert.deepEqual(key(s.openTurns()), key(oldOpen(sql)));
    for (const g of gids) assert.deepEqual(key(s.queued(g)), key(oldQueued(sql, g)));
  }
  const cold = new CtxStore(sql);
  assert.deepEqual(key(cold.openTurns()), key(s.openTurns()));
  for (const b of oldOpen(sql).filter((x) => x.mid)) assert.equal(s.bridgeByMid("gw", b.mid)?.state, cold.bridgeByMid("gw", b.mid)?.state);
});

test("热实例里回调按 mid 找与重算工作状态不读 ctx_bridge; 按群开着的部分索引已删", () => {
  const raw = memSql();
  const reads: string[] = [];
  const sql = { exec: (q: string, ...b: unknown[]) => (/^\s*select/i.test(q) && /ctx_bridge\b/.test(q) && reads.push(q), raw.exec(q, ...(b as never[]))) } as unknown as SqlStorage;
  const s = new CtxStore(sql);
  for (let i = 0; i < 30; i++) s.bridge({ gid: "g1", seq: i, room: "r1", gateway: "gw", mid: `m${i}`, state: i < 25 ? "watching" : "forwarded", reason: "", at: NOW - (30 - i) * MIN, done: NOW - (30 - i) * MIN });
  s.openTurns();
  s.bridgeRoom("r1", NOW - CTX_BRIDGE_TIMEOUT_MS - CTX_WORK_SHOW_MS, NOW - CTX_WORK_SHOW_MS); // 落定的那份按需装 (#1932), 热实例已装过
  reads.length = 0;
  for (let k = 0; k < 10; k++) {
    s.bridgeRoom("r1", NOW - CTX_BRIDGE_TIMEOUT_MS - CTX_WORK_SHOW_MS, NOW - CTX_WORK_SHOW_MS);
    assert.equal(s.bridgeByMid("gw", "m27")?.mid, "m27");
    s.bridgeDone(s.bridgeByMid("gw", `m${25 + (k % 5)}`)!, "watching", "", NOW);
  }
  assert.deepEqual(reads, []);
  assert.equal(raw.exec<{ n: number }>("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'index' AND name = 'ctx_bridge_open'").one().n, 0);
});
