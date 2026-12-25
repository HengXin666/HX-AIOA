import assert from "node:assert/strict";
import { test } from "node:test";
import { CtxStore, type Bridge, type BridgeState } from "../src/ctx/store";
import { memSql } from "./sql";

// #1591: 写转发行时内存里有这一行就只 SET 变了的列, mid 索引只收有 mid 的行; 库里每行与改前整行 upsert 逐列一致
const MIN = 60_000;
const NOW = 1_800_000_000_000;
const ALL = "SELECT gid, seq, room, gateway, mid, state, reason, at, done, turn, live FROM ctx_bridge ORDER BY gid, seq";

function rng(seed: number) {
  let s = seed;
  return () => ((s = (s * 1103515245 + 12345) % 2 ** 31), s / 2 ** 31);
}

// 改前的写法: 不看内存, 每次整行 upsert
function legacy(sql: SqlStorage): CtxStore {
  const s = new CtxStore(sql);
  (s as unknown as { bo: { row: () => undefined } }).bo.row = () => undefined;
  return s;
}

function logged(sql: SqlStorage) {
  const log: string[] = [];
  const wrapped = { exec: (q: string, ...b: unknown[]) => (/ctx_bridge/.test(q) && !/^\s*select/i.test(q) && log.push(q), sql.exec(q, ...b)) } as unknown as SqlStorage;
  return { sql: wrapped, log };
}

test("一次转发: 占坑整行写, 记 mid 只 UPDATE mid 一列", () => {
  const { sql, log } = logged(memSql());
  const s = new CtxStore(sql);
  s.openTurns();
  const row: Bridge = { gid: "g", seq: 1, room: "r", gateway: "gw", mid: "", state: "forwarded", reason: "", at: NOW, done: 0 };
  s.bridge(row);
  log.length = 0;
  s.bridge({ ...row, mid: "m1" });
  assert.deepEqual(log, ["UPDATE ctx_bridge SET mid = ? WHERE gid = ? AND seq = ? RETURNING *"]);
  assert.equal(s.bridgeByMid("gw", "m1")?.seq, 1);
  log.length = 0;
  s.bridge({ ...row, mid: "m1" });
  assert.deepEqual(log, [], "没变不写库");
});

test("随机转发, 排队放行, 失败落定, 回调, 盯梢, 清理, 换实例: 库里每行与改前整行 upsert 逐列一致", () => {
  const a = memSql(), b = memSql();
  let s = new CtxStore(a);
  let old = legacy(b);
  const r = rng(11);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
  let t = NOW - 30 * MIN;
  for (let i = 0; i < 600; i++) {
    t += Math.floor(r() * 20_000);
    const op = r();
    const open = s.openTurns();
    const p = open.length ? pick(open) : undefined;
    const both = (f: (x: CtxStore) => void) => (f(s), f(old));
    if (op < 0.3 || !p) {
      const row: Bridge = { gid: pick(["g1", "g2"]), seq: i, room: pick(["r1", "r2"]), gateway: "gw", mid: "", state: r() < 0.2 ? "queued" : "forwarded", reason: "", at: t, done: 0 };
      both((x) => x.bridge(row));
      if (row.state === "forwarded" && r() < 0.9) both((x) => x.bridge({ ...row, mid: `m${i}` }));
    } else if (op < 0.4) {
      const state: BridgeState = pick(["forwarded", "failed", "queued", "replied"]);
      const row = { ...p, state, reason: state === "failed" ? "x" : "", done: state === "failed" || state === "replied" ? t : p.done, ...(r() < 0.3 ? { at: t } : {}) };
      both((x) => x.bridge(row));
    } else if (op < 0.55 && p.state === "forwarded" && p.mid) {
      const to: BridgeState = r() < 0.8 ? "watching" : "failed";
      both((x) => x.bridgeDone(p, to, "", t));
    }
    else if (op < 0.65) both((x) => x.bridgeAlive(p, t));
    else if (op < 0.75 && p.state === "watching") both((x) => x.bridgeSeen(p, t + 11 * MIN));
    else if (op < 0.85 && p.state === "watching") both((x) => x.bridgeEnd(p, t));
    else if (op < 0.9) both((x) => x.prune(t));
    else if (op < 0.93) (s = new CtxStore(a)), (old = legacy(b));
    assert.deepEqual(a.exec(ALL).toArray(), b.exec(ALL).toArray(), `第 ${i} 步`);
  }
});

test("按 mid 找与发送列表走 mid 部分索引, 空 mid 不进索引", () => {
  const sql = memSql();
  const s = new CtxStore(sql);
  s.bridge({ gid: "g", seq: 1, room: "r", gateway: "gw", mid: "", state: "queued", reason: "", at: NOW, done: 0 });
  const plan = (q: string, ...b: unknown[]) => sql.exec<{ detail: string }>(`EXPLAIN QUERY PLAN ${q}`, ...b).toArray().map((x) => x.detail).join(" ");
  assert.match(plan("SELECT * FROM ctx_bridge WHERE gateway = ? AND mid = ? AND mid != ''", "gw", "m"), /USING INDEX ctx_bridge_mid2/);
  assert.equal(sql.exec<{ n: number }>("SELECT count(*) AS n FROM ctx_bridge INDEXED BY ctx_bridge_mid2 WHERE gateway = 'gw' AND mid != ''").toArray()[0]!.n, 0);
  assert.equal(sql.exec("SELECT name FROM sqlite_master WHERE name = 'ctx_bridge_mid'").toArray().length, 0, "旧索引删掉");
  assert.equal(new CtxStore(sql).bridgeByMid("gw", ""), null);
});
