import assert from "node:assert/strict";
import { test } from "node:test";
import { BridgeOpen, writeBridge, type LongEdge, type LongSnap } from "../src/ctx/bridge-open";
import { OPEN_RECENT_SQL } from "../src/ctx/bridge-vps";
import { CtxStore, type Bridge } from "../src/ctx/store";
import { meteredSql } from "./metered";
import { memSql } from "./sql";

// #1972: 回执观测的 3 天落定窗口 (settledLong) 原来每次冷唤醒整读一遍 (线上约 426 行), 拉回叠层 (reset(true)) 后再整读一遍;
// 改成存边缘底, 冷唤醒只补存下之后落定的; 拉回叠层不丢; 清理删行 (reset()) 照旧整个作废并丢底
const MIN = 60_000;
const DAY = 86_400_000;

function fakeEdge(): LongEdge & { snap: LongSnap | null } {
  const e = {
    snap: null as LongSnap | null,
    get: async () => (e.snap ? (JSON.parse(JSON.stringify(e.snap)) as LongSnap) : null),
    put: async (s: LongSnap) => void (e.snap = JSON.parse(JSON.stringify(s)) as LongSnap),
    drop: async () => void (e.snap = null),
  };
  return e;
}

const key = (rows: readonly Bridge[]) => rows.map((r) => `${r.gid}|${r.seq}|${r.state}|${r.reason}|${r.done}`).sort().join(",");
const row = (i: number, now: number, state: Bridge["state"], done: number): Bridge => ({ gid: `g${i % 7}`, seq: i + 1, room: `r${i % 9}`, gateway: "gw", mid: `m${i}`, state, reason: "", at: done ? done - 30_000 : now - MIN, done }) as Bridge;

function seed(now: number): SqlStorage {
  const sql = memSql();
  new CtxStore(sql);
  // 3 天内落定 420 行, 开着的 20 行
  for (let i = 0; i < 440; i++) writeBridge(sql, undefined, i < 20 ? row(i, now, "forwarded", 0) : row(i, now, i % 5 ? "replied" : "failed", now - (i * 9 * MIN) % (3 * DAY) - MIN))!.toArray();
  return sql;
}

function make(sql: SqlStorage, held: Bridge[] = []) {
  return new BridgeOpen(sql, (r) => r, () => held, () => sql.exec<Bridge>(OPEN_RECENT_SQL, 0).toArray(), () => null, (floor) => sql.exec<Bridge>(OPEN_RECENT_SQL, floor).toArray());
}

const LONG = /ctx_bridge_settled/;

test("冷唤醒: 3 天落定窗口从边缘的底装, 只补存下之后落定的; 结果同整读", async () => {
  const now = Date.now();
  const base = seed(now);
  const edge = fakeEdge();
  const prev = make(base);
  await prev.warmLong(edge);
  prev.settledLong(now - 3 * DAY);
  await prev.idle();
  assert.ok(edge.snap, "装成后存底");
  // 存下之后: 新落定 3 行, 一行开着的落定, 一行落定的又开着 (落定后再盯梢), 一行落定的改了原因
  const later = now + 2 * MIN;
  writeBridge(base, undefined, row(500, later, "replied", later - 1000))!.toArray();
  writeBridge(base, undefined, row(501, later, "failed", later - 900))!.toArray();
  writeBridge(base, undefined, row(502, later, "replied", later - 800))!.toArray();
  writeBridge(base, undefined, { ...row(3, later, "replied", later - 700) })!.toArray();
  writeBridge(base, undefined, { ...row(30, later, "watching", later - 600) })!.toArray();
  writeBridge(base, undefined, { ...row(31, later, "failed", later - 500), reason: "timeout" })!.toArray();
  const m = meteredSql(base);
  const bo = make(m.sql);
  await bo.warmLong(edge);
  const got = key(bo.settledLong(later - 3 * DAY));
  const read = m.rowsRead(LONG);
  console.log(`#1972 冷唤醒 3 天窗口: 落定的读 ${read} 行 (改前整读约 ${key(make(base).settledLong(later - 3 * DAY)).split(",").length})`);
  assert.ok(read < 20, `读了 ${read} 行`);
  assert.equal(got, key(make(base).settledLong(later - 3 * DAY)));
});

test("拉回叠层 (reset(true)) 不再整读, 补上叠层里落定的; 清理删行 (reset()) 整读并丢底", async () => {
  const now = Date.now();
  const base = seed(now);
  const m = meteredSql(base);
  const held: Bridge[] = [];
  const edge = fakeEdge();
  const bo = make(m.sql, held);
  await bo.warmLong(edge);
  bo.settledLong(now - 3 * DAY);
  held.push(row(600, now, "replied", now - 2000)); // 叠层里落定的 (库里还是 forwarded 的那种)
  m.reset();
  bo.reset(true);
  const got = key(bo.settledLong(now - 3 * DAY));
  assert.ok(m.rowsRead(LONG) === 0, `拉回叠层后读了 ${m.rowsRead(LONG)} 行`);
  assert.equal(got, key(make(base, held).settledLong(now - 3 * DAY)));
  await bo.idle();
  assert.ok(edge.snap);
  bo.reset();
  await bo.idle();
  assert.equal(edge.snap, null, "清理删行丢底");
  m.reset();
  bo.settledLong(now - 3 * DAY);
  assert.ok(m.rowsRead(LONG) > 400, "清理后整读");
});

test("没有底, 版本不对, 底盖不住 since: 照旧整读", async () => {
  const now = Date.now();
  const base = seed(now);
  for (const snap of [null, { v: 99, at: now, from: now - 3 * DAY, rows: [] }, { v: 1, at: now, from: now - DAY, rows: [] }] as (LongSnap | null)[]) {
    const edge = fakeEdge();
    edge.snap = snap;
    const m = meteredSql(base);
    const bo = make(m.sql);
    await bo.warmLong(edge);
    const got = key(bo.settledLong(now - 3 * DAY));
    assert.ok(m.rowsRead(LONG) > 400);
    assert.equal(got, key(make(base).settledLong(now - 3 * DAY)));
  }
});
