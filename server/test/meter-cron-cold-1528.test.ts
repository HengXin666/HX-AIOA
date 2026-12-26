import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { PERSIST_MS, type Saved, SqlMeter } from "../src/sql-meter";
import { meterHub } from "../src/sql-meter-hub";
import { memSql } from "./sql";

// #1528: 丢段全落在 cron halfHourly 冷唤醒 (:00/:30), 那时边缘缓存读不到或读到旧份; cron 冷唤醒不再从库接, 累计留内存, 下一个入口从边缘缓存接上, 不丢数不记丢段

const NOW = Date.parse("Fri 2026-12-25 8:30 AM UTC (UTC+00:00)");
// 入口包装里 leave 用 Date.now(), 不冻住时钟则过了 12-25 当天就和 NOW 不在同一天 (计量按 UTC 日换份)
beforeEach(() => mock.timers.enable({ apis: ["Date"], now: NOW }));
afterEach(() => mock.timers.reset());
const DAY = "2026-12-25";
const M = 60_000;
const copy = (at: number, putAt: number, wakes: number, r: number): Saved => ({ day: DAY, since: NOW - 8 * 60 * M, wakes, entries: { x: wakes }, rows: [{ entry: "x", stmt: "s", n: wakes, r, w: 0 }], at, putAt, restores: { edge: 0, store: 0, fresh: 1 } });

function setup(edgeInCron: "miss" | "stale") {
  const kv = new Map<string, unknown>();
  let puts = 0;
  const s = { sql: memSql(), get: async (k: string) => structuredClone(kv.get(k)), put: async (k: string, v: unknown) => { puts++; kv.set(k, structuredClone(v)); }, delete: async () => true } as unknown as DurableObjectStorage;
  // 库里: 20 分钟前落的那份; 边缘: 被回收前最后一份 (更新, 更多)
  kv.set("sql_meter", copy(NOW - 20 * M, NOW - 20 * M, 40, 9_000));
  let last: Saved | null = copy(NOW - 2 * M, NOW - 20 * M, 55, 12_000);
  const ctx = { cron: false };
  const edge = {
    get: async () => (ctx.cron ? (edgeInCron === "miss" ? null : copy(NOW - 40 * M, NOW - 40 * M, 30, 5_000)) : structuredClone(last)),
    put: async (_u: string, x: Saved) => { if (!ctx.cron) last = structuredClone(x); },
  };
  const meter = new SqlMeter(PERSIST_MS, edge);
  const store = meter.wrap(s);
  class Hub {
    readonly meter = meter;
    async ping(): Promise<string> {
      await store.get("k");
      return "ok";
    }
    async halfHourly(): Promise<string> {
      ctx.cron = true;
      await store.get("c");
      // 归档 (#1504) 读报表; 冷时只读库里那份
      const rep = await meter.report(NOW, false, false);
      return String(rep.rowsRead);
    }
  }
  meterHub(Hub, ["ping", "halfHourly"]);
  return { hub: new Hub(), meter, ctx, kv, puts: () => puts };
}

for (const mode of ["miss", "stale"] as const) {
  test(`cron 冷唤醒 (边缘缓存${mode === "miss" ? "读不到" : "读到旧份"}): 不从库接, 不落库, 不记丢段; 下一个入口从边缘缓存接上, cron 的读与唤醒都在`, async () => {
    const { hub, meter, ctx, puts } = setup(mode);
    const arc = await hub.halfHourly();
    assert.equal(arc, "9000", "归档读的是库里那份 (9,000 行), 不是边缘旧份");
    assert.equal(puts(), 0, "cron 冷唤醒不落库");
    assert.equal(meter.hold, false);
    ctx.cron = false;
    await hub.ping();
    const r = await meter.report(NOW + M);
    assert.equal(r.restores?.edge, 1, "从边缘缓存接上");
    assert.equal(r.restores?.store, 0);
    assert.equal(r.gaps, undefined, "不记丢段");
    assert.equal(r.wakes, 56, "边缘 55 + 这次唤醒");
    assert.equal(r.entries["cron halfHourly"], 1);
    assert.equal(r.entries["rpc ping"], 1);
    assert.ok((r.rows.find((x) => x.entry === "x")?.r ?? 0) === 12_000, "被回收前的计量都在");
    assert.ok(r.rows.some((x) => x.entry === "cron halfHourly"), "cron 自己的读并进来了");
  });
}

test("实例已接上当天那份时 cron 照旧: 并进, 到点落库", async () => {
  const { hub, meter, ctx, puts } = setup("miss");
  await hub.ping();
  ctx.cron = true;
  await hub.halfHourly();
  ctx.cron = false;
  assert.equal(puts(), 1, "离上次落库 20 分钟, cron 落一次");
  const r = await meter.report(NOW + M);
  assert.equal(r.entries["cron halfHourly"], 1);
  assert.equal(r.gaps, undefined);
});
