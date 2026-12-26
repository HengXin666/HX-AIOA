import assert from "node:assert/strict";
import { test } from "node:test";
import { CtxStore, type Bridge, type BridgeState } from "../src/ctx/store";
import { VALID_MS, type LastEdge, type LastSnap } from "../src/ctx/bridge-last";
import { memSql } from "./sql";

// #1603: 各令牌最近一回合存一份到边缘缓存, 冷唤醒拿它当底并上 bridge-open 内存里的行, 不再按令牌整批读 ctx_bridge; 结果与库里逐令牌取 seq 最大的一致
const MIN = 60_000;
const GIDS = ["g1", "g2", "g3", "g4", "g5"];
const LATEST = /json_each/;

function rng(seed: number) {
  let s = seed;
  return () => ((s = (s * 1103515245 + 12345) % 2 ** 31), s / 2 ** 31);
}

function fakeEdge(): LastEdge & { snap: LastSnap | null } {
  const e = {
    snap: null as LastSnap | null,
    get: async () => (e.snap ? (JSON.parse(JSON.stringify(e.snap)) as LastSnap) : null),
    put: async (s: LastSnap) => void (e.snap = JSON.parse(JSON.stringify(s)) as LastSnap),
    drop: async () => void (e.snap = null),
  };
  return e;
}

function counted() {
  const raw = memSql();
  const n = { latest: 0 };
  const sql = { exec: (q: string, ...b: unknown[]) => (LATEST.test(q) && /ctx_bridge/.test(q) && n.latest++, raw.exec(q, ...b)) } as unknown as SqlStorage;
  return { raw, sql, n };
}

// 库里的真值: 每把令牌 seq 最大的一行 (盯梢中的 done 由内存盖, 对拍不比)
const truth = (raw: SqlStorage, gid: string) => raw.exec<Bridge>("SELECT * FROM ctx_bridge WHERE gid = ? ORDER BY seq DESC LIMIT 1", gid).toArray()[0] ?? null;
const key = (b: Bridge | null | undefined) => (b ? `${b.gid}|${b.seq}|${b.state}|${b.mid}|${b.reason}|${b.at}|${b.state === "watching" ? "" : b.done}|${b.turn ?? ""}` : "none");

async function cold(sql: SqlStorage, edge: LastEdge, now: number): Promise<CtxStore> {
  const s = new CtxStore(sql);
  await s.lb.warm(edge, now);
  return s;
}

test("随机转发, 落定, 盯梢, 换实例: 冷唤醒用边缘那份当底, 最近一回合与库里一致, 不再整批读表", async () => {
  const { raw, sql, n } = counted();
  const edge = fakeEdge();
  let s = await cold(sql, edge, Date.now());
  const r = rng(5);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
  let colds = 0;
  for (let i = 0; i < 500; i++) {
    const t = Date.now();
    const op = r();
    const open = s.openTurns();
    const p = open.length ? pick(open) : undefined;
    if (op < 0.35 || !p) {
      const row: Bridge = { gid: pick(GIDS), seq: i, room: "r", gateway: "gw", mid: "", state: r() < 0.2 ? "queued" : "forwarded", reason: "", at: t, done: 0 };
      s.bridge(row);
      if (row.state === "forwarded") s.bridge({ ...row, mid: `m${i}` });
    } else if (op < 0.5 && p.state === "forwarded" && p.mid) s.bridgeDone(p, (r() < 0.7 ? "watching" : "failed") as BridgeState, "", t);
    else if (op < 0.6 && p.state === "watching") s.bridgeEnd(p, t);
    else if (op < 0.65) s.bridge({ ...p, state: "failed", reason: "x", done: t });
    else if (op < 0.8) {
      await s.lb.idle();
      s = await cold(sql, edge, t);
      colds++;
    }
    const got = s.bridgeLatestMany(GIDS);
    for (const g of GIDS) assert.equal(key(got.get(g)), key(truth(raw, g)), `第 ${i} 步 ${g}`);
  }
  assert.ok(colds > 50, `换实例 ${colds} 次`);
  assert.equal(n.latest, 1, "只有第一次 (没有边缘那份) 整批读表");
});

test("边缘那份过期, 版本不对, 或清理过: 照旧读表", async () => {
  const { sql, n } = counted();
  const edge = fakeEdge();
  const now = Date.now();
  const s = new CtxStore(sql);
  await s.lb.warm(edge, now);
  s.bridge({ gid: "g1", seq: 1, room: "r", gateway: "gw", mid: "m1", state: "forwarded", reason: "", at: now, done: 0 });
  s.bridgeLatestMany(["g1"]);
  await s.lb.idle();
  assert.equal(n.latest, 1);
  assert.ok(edge.snap);
  const late = await cold(sql, edge, now + VALID_MS + MIN);
  late.lb.many(["g1"], now + VALID_MS + MIN);
  assert.equal(n.latest, 2, "过期的底不用");
  edge.snap = { ...edge.snap!, v: 999 };
  (await cold(sql, edge, now)).bridgeLatestMany(["g1"]);
  assert.equal(n.latest, 3, "版本不对不用");
  s.prune(now);
  await s.lb.idle();
  assert.equal(edge.snap, null, "清理删掉边缘那份");
});

test("改旧行的标签 (落定行 done 早于现在): 只换那一把令牌并重存边缘 (#1741), 下次冷唤醒拿到改后的行", async () => {
  const { raw, sql, n } = counted();
  const edge = fakeEdge();
  const now = Date.now();
  const s = await cold(sql, edge, now);
  s.bridge({ gid: "g1", seq: 1, room: "r", gateway: "gw", mid: "m1", state: "failed", reason: "x", at: now - 60 * MIN, done: now - 60 * MIN });
  s.bridgeLatestMany(["g1"]);
  await s.lb.idle();
  assert.ok(edge.snap);
  s.bridge({ gid: "g1", seq: 1, room: "r", gateway: "gw", mid: "m1", state: "replied", reason: "", at: now - 60 * MIN, done: now - 60 * MIN });
  await s.lb.idle();
  assert.equal(edge.snap?.rows.find(([g]) => g === "g1")?.[1]?.state, "replied");
  const next = await cold(sql, edge, now);
  n.latest = 0;
  assert.equal(key(next.bridgeLatestMany(["g1"]).get("g1")), key(truth(raw, "g1")));
  assert.equal(n.latest, 0);
});
