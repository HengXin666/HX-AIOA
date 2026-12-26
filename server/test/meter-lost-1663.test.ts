import assert from "node:assert/strict";
import { test } from "node:test";
import type { CfSqlHour, CfSqlPart } from "@hx-aioa/protocol";
import { type BilledBucket, coverOf } from "../src/ctx/cf-cover";
import { PERSIST_MS, SqlMeter } from "../src/sql-meter";
import { memSql } from "./sql";

// #1663 lost 计量盲区: 丢段桶里丢段外已进入口的读不再算 lost; 累计行读写涨够也落库, 收窄丢段

const T0 = Date.parse("Sat 2026-12-26 05:00 AM UTC (UTC+00:00)");
const M = 60_000;
const bk = (min: number, r: number, w = 0): BilledBucket => ({ at: T0 + min * M, r, w, d: 0 });
const obj = (buckets: BilledBucket[]) => ({ ns: "n", cls: "Hub", id: "a", rowsRead: buckets.reduce((n, b) => n + b.r, 0), rowsWritten: buckets.reduce((n, b) => n + b.w, 0), duration: 1, buckets });
const part = (r: number, w: number, gaps: CfSqlPart["gaps"]): CfSqlPart => ({ name: "主 Hub", wakes: 22, rowsRead: r, rowsWritten: w, since: T0 - 5 * 3_600_000, gaps });
const hour = (r: number, w: number): CfSqlHour => ({ at: T0, wakes: 22, rowsRead: r, rowsWritten: w, entries: {}, rows: [] });
// 13 时 (05 UTC) 的形状: 三个桶碰到两段丢段, 账单 48,163, 计量 34,880
const buckets = [bk(0, 12_000, 200), bk(15, 12_000, 150), bk(30, 13_219, 175), bk(45, 10_944, 214)];
const gaps = [{ from: T0 + 69_000, to: T0 + 10 * M + 48_000 }, { from: T0 + 21 * M + 21_000, to: T0 + 38 * M + 2_000 }];
const at = { at: T0 + 90 * M, billAt: T0 + 90 * M, granular: true };

test("丢段桶里有已计量的读: lost 封顶到该小时残差, 余下记 lostIn (#1663)", () => {
  const c = coverOf({ billed: [{ name: "主 Hub", o: obj(buckets), status: "metered" }], parts: [part(34_880, 384, gaps)], hours: [hour(34_880, 384)], ...at });
  // 改前: 三桶整桶 37,219 全记 lost, 比账单 - 计量 13,283 还大
  assert.deepEqual(c.lost, { r: 13_283, w: 355 });
  assert.deepEqual(c.lostIn, { r: 37_219 - 13_283, w: 525 - 355 });
  assert.deepEqual(c.hourly[0]?.lost, { r: 13_283, w: 355 });
  assert.equal(c.objects[0]?.lostRead, 13_283);
});

test("丢段那小时没有计量: 整桶照旧记 lost, 不带 lostIn (#1663)", () => {
  const c = coverOf({ billed: [{ name: "主 Hub", o: obj(buckets), status: "metered" }], parts: [part(0, 0, gaps)], hours: [], ...at });
  assert.deepEqual(c.lost, { r: 37_219, w: 525 });
  assert.equal(c.lostIn, undefined);
});

test("计量比账单多 (落到后一小时): lost 记 0, 整桶进 lostIn, 对象不带 lostRead (#1663)", () => {
  const c = coverOf({ billed: [{ name: "主 Hub", o: obj(buckets), status: "metered" }], parts: [part(50_000, 900, gaps)], hours: [hour(50_000, 900)], ...at });
  assert.deepEqual(c.lost, { r: 0, w: 0 });
  assert.deepEqual(c.lostIn, { r: 37_219, w: 525 });
  assert.equal(c.objects[0]?.lostRead, undefined);
});

function puts(rows: number) {
  const kv = new Map<string, unknown>();
  const put: string[] = [];
  const storage = {
    sql: memSql(),
    get: async (k: string) => structuredClone(kv.get(k)),
    put: async (k: string, v: unknown) => (put.push(k), kv.set(k, structuredClone(v))),
    delete: async (k: string) => kv.delete(k),
  } as unknown as DurableObjectStorage;
  const m = new SqlMeter(PERSIST_MS, { get: async () => null, put: async () => undefined }, rows);
  return { m, store: m.wrap(storage), put };
}

test("20 分钟内累计行读写涨够 PERSIST_ROWS 也落库, 没涨够不落 (#1663)", async () => {
  const run = async (rows: number) => {
    const { m, store, put } = puts(rows);
    for (let i = 0; i < 120; i++) {
      m.enter("GET /x");
      await store.get(`k${i}`);
      await m.leave(T0 + i * 1_000);
    }
    return put.filter((k) => k === "sql_meter").length;
  };
  // 头一次入口结束落一次 (从没落过), 之后 2 分钟里没到 20 分钟
  assert.equal(await run(Number.POSITIVE_INFINITY), 1);
  const n = await run(50);
  assert.ok(n >= 3 && n <= 6, `按量落 ${n} 次`);
});
