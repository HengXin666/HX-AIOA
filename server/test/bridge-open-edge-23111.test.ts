import assert from "node:assert/strict";
import { test } from "node:test";
import { BridgeOpen, SETTLED_KEEP_MS, writeBridge, type OpenEdge, type OpenSnap } from "../src/ctx/bridge-open";
import { OPEN_RECENT_SQL } from "../src/ctx/bridge-vps";
import { CtxStore, type Bridge, type BridgeState } from "../src/ctx/store";
import { meteredSql } from "./metered";
import { memSql } from "./sql";

// #23111: 开着的与刚落定的转发行存一份到边缘, 冷唤醒拿它当底只补存下之后的变化; 读出的结果 (开着的, 工作状态窗口, 按 mid 找) 与整读一致, 读行压到两成内
const MIN = 60_000;
const GIDS = ["g1", "g2", "g3", "g4"];
const ROOMS = ["r1", "r2", "r3", "r4", "r5", "r6"];

function rng(seed: number) {
  let s = seed;
  return () => ((s = (s * 1103515245 + 12345) % 2 ** 31), s / 2 ** 31);
}

function fakeEdge(): OpenEdge & { snap: OpenSnap | null; puts: number } {
  const e = {
    snap: null as OpenSnap | null,
    puts: 0,
    get: async () => (e.snap ? (JSON.parse(JSON.stringify(e.snap)) as OpenSnap) : null),
    put: async (s: OpenSnap) => void (e.puts++, (e.snap = JSON.parse(JSON.stringify(s)) as OpenSnap)),
    drop: async () => void (e.snap = null),
  };
  return e;
}

// 叠层用着时的读法 (bridge-vps openRows / openSince): 按群序索引, floor 之后开着的
const open = (sql: SqlStorage, edge: OpenEdge | null) => {
  const bo = new BridgeOpen(sql, (r) => r, () => [], () => sql.exec<Bridge>(OPEN_RECENT_SQL, 0).toArray(), () => null, (floor) => sql.exec<Bridge>(OPEN_RECENT_SQL, floor).toArray());
  return { bo, warm: (now: number) => bo.warm(edge, now) };
};
const key = (rows: readonly Bridge[] | null) => (rows ?? []).map((r) => `${r.gid}|${r.seq}|${r.state}|${r.mid}|${r.at}|${r.done}`).sort().join(",");

function seedRows(sql: SqlStorage, now: number, n: number, r: () => number): number {
  // 窗口里的存量: 7 小时内的转发, 大部分已落定 (落定窗口外的不进内存)
  for (let i = 0; i < n; i++) {
    const at = now - Math.floor(r() * 6 * 60 * MIN);
    const settled = r() < 0.8;
    const b: Bridge = { gid: GIDS[i % GIDS.length]!, seq: i + 1, room: ROOMS[i % ROOMS.length]!, gateway: "gw", mid: `m${i + 1}`, state: settled ? (r() < 0.8 ? "replied" : "failed") : r() < 0.1 ? "queued" : "forwarded", reason: "", at, done: settled ? Math.min(now - 10_000, at + Math.floor(r() * 60 * MIN)) : 0 };
    writeBridge(sql, undefined, b)!.toArray();
  }
  return n;
}

test("随机转发, 落定, 放行, 换实例: 从边缘的底装与整读逐条一致", async () => {
  const sql = memSql();
  new CtxStore(sql); // 建表
  const r = rng(11);
  let now = Date.now();
  let seq = seedRows(sql, now, 300, r);
  const edge = fakeEdge();
  let cur = open(sql, edge);
  await cur.warm(now);
  let seeded = 0;
  for (let i = 0; i < 400; i++) {
    now = Date.now();
    const op = r();
    const opens = cur.bo.opens(now);
    const p = opens.length ? opens[Math.floor(r() * opens.length)] : undefined;
    let b: Bridge | null = null;
    if (op < 0.35 || !p) b = { gid: GIDS[Math.floor(r() * 4)]!, seq: ++seq, room: ROOMS[Math.floor(r() * 6)]!, gateway: "gw", mid: "", state: r() < 0.2 ? "queued" : "forwarded", reason: "", at: now, done: 0 };
    else if (p.state === "queued") b = { ...p, state: "forwarded", at: now }; // 放行: 只改 at 与状态
    else if (op < 0.6 && !p.mid) b = { ...p, mid: `m${p.seq}` };
    else if (op < 0.75) b = { ...p, state: "watching" as BridgeState, done: now };
    else b = { ...p, state: (r() < 0.8 ? "replied" : "failed") as BridgeState, done: now };
    const row = cur.bo.row(b.gid, b.seq) ?? sql.exec<Bridge>("SELECT * FROM ctx_bridge WHERE gid = ? AND seq = ?", b.gid, b.seq).toArray()[0];
    const w = writeBridge(sql, row, b);
    if (w) cur.bo.put(w.toArray());
    if (r() < 0.08) {
      await cur.bo.idle();
      const m = meteredSql(sql);
      const warm = open(m.sql, edge);
      await warm.warm(now);
      const full = open(sql, null).bo;
      const at = now - SETTLED_KEEP_MS + 2 * MIN, done = now - 2 * MIN;
      assert.equal(key(warm.bo.opens(now)), key(full.opens(now)), `第 ${i} 步 开着的`);
      assert.equal(key(warm.bo.recent(at, done, now)), key(full.recent(at, done, now)), `第 ${i} 步 工作状态窗口`);
      assert.equal(key(warm.bo.settledSince(done, now)), key(full.settledSince(done, now)), `第 ${i} 步 刚落定`);
      for (const x of full.opens(now).filter((x) => x.mid)) assert.equal(warm.bo.byMid("gw", x.mid, now)?.state, x.state);
      if (edge.snap) seeded++;
      cur = warm;
    }
  }
  assert.ok(seeded >= 20, `换实例次数 ${seeded}`);
});

test("冷唤醒装内存表的读行: 从边缘的底装压到整读的两成内; 没有底, 底过期或清理后照旧整读", async () => {
  const sql = memSql();
  new CtxStore(sql);
  const now = Date.now();
  seedRows(sql, now, 600, rng(3));
  const edge = fakeEdge();
  const reads = async (e: OpenEdge | null, t = now) => {
    const m = meteredSql(sql);
    const x = open(m.sql, e);
    await x.warm(t);
    m.reset();
    x.bo.opens(t);
    x.bo.settledSince(t - SETTLED_KEEP_MS + MIN, t);
    await x.bo.idle();
    return m.rowsRead(/ctx_bridge/);
  };
  const full = await reads(edge); // 头一次没有底: 整读, 顺手存一份
  assert.ok(edge.snap, "整读后存下底");
  const seeded = await reads(edge);
  assert.ok(full > 100, `整读 ${full} 行`);
  assert.ok(seeded <= full * 0.2, `从底装 ${seeded} 行, 整读 ${full} 行`);
  assert.equal(await reads(edge, now + SETTLED_KEEP_MS + MIN) > full * 0.2, true, "底过期照旧整读");
  const x = open(sql, edge);
  await x.warm(now);
  x.bo.opens(now);
  x.bo.reset();
  await x.bo.idle();
  assert.equal(edge.snap, null, "清理删过行: 边缘那份一起删");
});
