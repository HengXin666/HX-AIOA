import assert from "node:assert/strict";
import { test } from "node:test";
import { BridgeOpen, SETTLED_KEEP_MS, writeBridge, type OpenEdge, type OpenSnap } from "../src/ctx/bridge-open";
import { OPEN_RECENT_SQL } from "../src/ctx/bridge-vps";
import { CtxStore, type Bridge } from "../src/ctx/store";
import { meteredSql } from "./metered";
import { memSql } from "./sql";

// #1943: 冷唤醒拉回叠层后 memReset 原来把边缘的底丢掉 (reset 里 seed = null 再 drop), 线上部署 #1933 后每次唤醒仍整读近 35 分钟落定的 (213 行/次);
// 拉回叠层的重装留着底照用, 只有清理删行才丢; 叠层没拉回前 fromSeed 补不了时底也不用掉
const MIN = 60_000;

function fakeEdge(): OpenEdge & { snap: OpenSnap | null } {
  const e = {
    snap: null as OpenSnap | null,
    get: async () => (e.snap ? (JSON.parse(JSON.stringify(e.snap)) as OpenSnap) : null),
    put: async (s: OpenSnap) => void (e.snap = JSON.parse(JSON.stringify(s)) as OpenSnap),
    drop: async () => void (e.snap = null),
  };
  return e;
}

const key = (rows: readonly Bridge[]) => rows.map((r) => `${r.gid}|${r.seq}|${r.state}|${r.done}`).sort().join(",");

function seed(now: number): SqlStorage {
  const sql = memSql();
  new CtxStore(sql);
  // 近 35 分钟落定 200 行 (线上约 213), 开着的 20 行
  for (let i = 0; i < 220; i++) {
    const at = now - (i % 30) * MIN - 60_000;
    const open = i < 20;
    writeBridge(sql, undefined, { gid: `g${i % 7}`, seq: i + 1, room: `r${i % 9}`, gateway: "gw", mid: `m${i}`, state: open ? "forwarded" : "replied", reason: "", at, done: open ? 0 : Math.min(now - 1000, at + 30_000) } as Bridge)!.toArray();
  }
  return sql;
}

// overlay: 叠层拉回了没有 (没拉回时 openSince 返回 null, 同 bridge-vps)
function make(sql: SqlStorage, overlay: { on: boolean }) {
  return new BridgeOpen(sql, (r) => r, () => [], () => (overlay.on ? sql.exec<Bridge>(OPEN_RECENT_SQL, 0).toArray() : null), () => null, (floor) => (overlay.on ? sql.exec<Bridge>(OPEN_RECENT_SQL, floor).toArray() : null));
}

test("冷唤醒: 拉回叠层的重装照用边缘的底, 落定的不整读; 结果同整读", async () => {
  const now = Date.now();
  const base = seed(now);
  const edge = fakeEdge();
  // 上一个实例装过并存了底
  const prev = make(base, { on: true });
  await prev.warm(edge, now);
  prev.settledSince(now - SETTLED_KEEP_MS + 2 * MIN, now); // 落定的装全了才存底
  await prev.idle();
  assert.ok(edge.snap);
  for (const order of ["叠层先拉回", "底先到"] as const) {
    const m = meteredSql(base);
    const ov = { on: false };
    const bo = make(m.sql, ov);
    if (order === "底先到") await bo.warm(edge, now + MIN);
    ov.on = true;
    bo.reset(true); // warmBridge 拉回叠层 → memReset
    if (order === "叠层先拉回") await bo.warm(edge, now + MIN);
    m.reset();
    const got = key(bo.recent(now - SETTLED_KEEP_MS + 2 * MIN, now - 2 * MIN, now + MIN));
    const settledRows = m.rowsRead(/ctx_bridge_settled/);
    console.log(`#1943 ${order}: 落定的读 ${settledRows} 行 (改前整读约 200)`);
    assert.ok(settledRows < 20, `${order}: 落定的读 ${settledRows} 行`);
    assert.equal(got, key(make(base, { on: true }).recent(now - SETTLED_KEEP_MS + 2 * MIN, now - 2 * MIN, now + MIN)));
  }
});

test("叠层没拉回前先被问到: 底不用掉, 拉回后重装照用; 清理删行 (reset 不带 keep) 才丢底", async () => {
  const now = Date.now();
  const base = seed(now);
  const edge = fakeEdge();
  const prev = make(base, { on: true });
  await prev.warm(edge, now);
  prev.settledSince(now - SETTLED_KEEP_MS + 2 * MIN, now); // 落定的装全了才存底
  await prev.idle();
  const m = meteredSql(base);
  const ov = { on: false };
  const bo = make(m.sql, ov);
  await bo.warm(edge, now + MIN);
  bo.opens(now + MIN); // 叠层没拉回: 整读 (同改前)
  ov.on = true;
  bo.reset(true);
  m.reset();
  bo.settledSince(now - SETTLED_KEEP_MS + 2 * MIN, now + MIN);
  assert.ok(m.rowsRead(/ctx_bridge_settled/) < 20, "拉回后用底");
  bo.reset();
  await bo.idle();
  assert.equal(edge.snap, null, "清理删行丢底");
});
