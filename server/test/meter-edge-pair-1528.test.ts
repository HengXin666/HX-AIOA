import assert from "node:assert/strict";
import { test } from "node:test";
import { PERSIST_MS, type Saved, SqlMeter } from "../src/sql-meter";
import { edgePair } from "../src/sql-meter-day";
import { memSql } from "./sql";

// #1528 续: 部署 #1530 后丢段不在 :00/:30 了, 但冷唤醒仍有边缘缓存读不到 (store 恢复 +3, stale 不涨), 退回 20 分钟前落库那份。
// 边缘缓存改两格轮流写: 每次写较旧那格, 读两格取新的; 一格丢了或坏了从另一格接上, 两格都读不到才从库接并记原因

const NOW = Date.parse("Fri 2026-12-25 8:25 PM UTC (UTC+00:00)");
const M = 60_000;

function world() {
  const cache = new Map<string, string>();
  const broken = new Set<string>();
  const raw = {
    get: async (u: string) => {
      if (broken.has(u)) throw new SyntaxError("Unexpected end of JSON input");
      const v = cache.get(u);
      return v ? (JSON.parse(v) as Saved) : null;
    },
    put: async (u: string, s: Saved) => void cache.set(u, JSON.stringify(s)),
  };
  const kv = new Map<string, unknown>();
  const storage = () => ({ sql: memSql(), get: async (k: string) => structuredClone(kv.get(k)), put: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async () => true }) as unknown as DurableObjectStorage;
  // 一个实例: 接上当天那份, 跑 n 个入口各读 1 个键, 然后被回收
  const run = async (t0: number, n: number) => {
    const meter = new SqlMeter(PERSIST_MS, edgePair(raw));
    const s = meter.wrap(storage());
    for (let i = 0; i < n; i++) {
      const call = meter.enter("x", t0 + i * 1000);
      await s.get("k");
      meter.span(call, t0 + i * 1000 + 10);
      await meter.leave(t0 + i * 1000 + 10);
    }
    return meter;
  };
  return { cache, broken, run };
}

const hits = async (m: SqlMeter, at: number) => (await m.report(at)).entries.x ?? 0;

test("最新一格丢了 (逐出或没写成): 从另一格接上, 只差最后一个入口, 不从库接不记丢段", async () => {
  const w = world();
  await w.run(NOW, 30);
  const keys = [...w.cache.keys()];
  assert.equal(keys.length, 2, "两格");
  // 删掉最后写的那格 (第 30 次写的是第 2 格)
  w.cache.delete(keys.find((k) => k.endsWith("~b"))!);
  const m = await w.run(NOW + 17 * M, 1);
  const r = await m.report(NOW + 17 * M + 5000);
  assert.equal(r.restores?.store, 0, "不从库接");
  assert.equal(r.restores?.edge, 1);
  assert.equal(r.gaps, undefined, "不记丢段");
  assert.equal(await hits(m, NOW + 17 * M + 6000), 30, "29 个从另一格接上 + 这次 1 个, 只差被删那格多的 1 个");
});

test("最新一格坏了 (解析失败): 同样从另一格接上", async () => {
  const w = world();
  await w.run(NOW, 7);
  w.broken.add([...w.cache.keys()].find((k) => !k.endsWith("~b"))!);
  const m = await w.run(NOW + 17 * M, 1);
  const r = await m.report(NOW + 17 * M + 5000);
  assert.equal(r.restores?.store, 0);
  assert.equal(r.gaps, undefined);
});

test("两格都没有才从库接, 记丢段与 edgeNone; 两格都坏记 edgeBad; 之后照常两格轮流写", async () => {
  const w = world();
  await w.run(NOW, 5);
  w.cache.clear();
  const m = await w.run(NOW + 17 * M, 1);
  const r = await m.report(NOW + 17 * M + 5000);
  assert.equal(r.restores?.store, 1);
  assert.equal(r.restores?.edgeNone, 1);
  assert.equal(r.gaps?.length, 1);
  assert.equal(w.cache.size, 2, "接上之后两格都有");
  for (const k of w.cache.keys()) w.broken.add(k);
  const m2 = await w.run(NOW + 40 * M, 1);
  const r2 = await m2.report(NOW + 40 * M + 5000);
  assert.equal(r2.restores?.edgeBad, 1);
});
