import assert from "node:assert/strict";
import { test } from "node:test";
import type { CfSqlHour, CfSqlPart } from "@hx-aioa/protocol";
import { type BilledBucket, coverOf } from "../src/ctx/cf-cover";
import { PERSIST_MS, type Saved, SqlMeter } from "../src/sql-meter";
import { edgePair } from "../src/sql-meter-day";
import { TAPE_ROWS, type TapeSink, tapeBack, tapeSql } from "../src/sql-meter-tape";
import { memSql } from "./sql";

// #1749 计量丢段按入口从 WAE 流水补回: 边缘缓存两格都丢的冷唤醒只能从库里接, 上次落库到这次唤醒之间的计量原来全丢 (lost);
// 现在每次并入的增量另写一份流水, 出报表时按丢段时间窗查回来, 按入口补回, 只剩没写进流水的尾巴

const T0 = Date.parse("Sat 2026-12-26 05:00 AM UTC (UTC+00:00)");
const M = 60_000;
type Row = Record<string, string | number>;

function world() {
  const cache = new Map<string, string>();
  const edge = edgePair({ get: async (u) => ((v) => (v ? (JSON.parse(v) as Saved) : null))(cache.get(u)), put: async (u, s) => void cache.set(u, JSON.stringify(s)) });
  const kv = new Map<string, unknown>();
  const points: Row[] = [];
  // WAE 写入: 一点一行, 列名同 SQL API
  const sink: TapeSink = {
    writeDataPoint: (p) => {
      const row: Row = { index1: p.indexes![0]!, _sample_interval: 1 };
      p.blobs!.forEach((b, i) => (row[`blob${i + 1}`] = b));
      p.doubles!.forEach((d, i) => (row[`double${i + 1}`] = d));
      points.push(row);
    },
  };
  const storage = () => ({ sql: memSql(), get: async (k: unknown) => (Array.isArray(k) ? new Map() : structuredClone(kv.get(k as string))), put: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async () => true }) as unknown as DurableObjectStorage;
  // 一个实例: 跑若干入口, 每个读 per 行 (KV 一次取 per 个键), 然后被回收
  const run = async (calls: { entry: string; at: number; per: number }[]) => {
    const meter = new SqlMeter(PERSIST_MS, edge);
    const s = meter.wrap(storage(), "", sink);
    for (const c of calls) {
      const call = meter.enter(c.entry, c.at);
      await s.get(Array.from({ length: c.per }, (_, i) => `k${i}`));
      meter.span(call, c.at + 10);
      await meter.leave(c.at + 10);
    }
    return meter;
  };
  // 假的 WAE SQL: 按丢段时间窗筛 (index1 相同, from < double1 < to)
  const query = (want: { index: string; gaps: { from: number; to: number }[] }[]) => async () =>
    points.filter((p) => want.some((x) => x.index === p.index1 && x.gaps.some((g) => Number(p.double1) > g.from && Number(p.double1) < g.to)));
  return { cache, points, run, query };
}

const reads = (n: number, per: number, entry: string, from: number) => Array.from({ length: n }, (_, i) => ({ entry, at: from + i * 1000, per }));

test("两格都丢的冷唤醒: 丢段里写进流水的读按入口补回, 只差不到 TAPE_ROWS 的尾巴, 落库前的不重复算 (#1749)", async () => {
  const w = world();
  // 第一个实例: 首个入口就到期落一次库, 之后 05:01 起 7,500 行读 (不到 PERSIST_ROWS, 20 分钟内) 只在边缘缓存里
  await w.run([...reads(1, 100, "GET /boot", T0), ...reads(50, 100, "POST /api/v1/ctx/send · cli", T0 + M), ...reads(25, 100, "alarm cloud-agent", T0 + 3 * M)]);
  w.cache.clear();
  const m = await w.run(reads(1, 1, "GET /api/v1/ctx/me", T0 + 10 * M));
  const r = await m.report(T0 + 10 * M + 5000);
  assert.equal(r.restores?.edgeNone, 1, "两格都没有, 从库接");
  assert.equal(r.gaps?.length, 1);
  assert.equal(r.tape, "hub");
  const part: CfSqlPart = { name: "主 Hub", wakes: r.wakes, rowsRead: r.rowsRead, rowsWritten: r.rowsWritten, gaps: r.gaps, tape: r.tape };
  const got = await tapeBack([part], w.query([{ index: "hub", gaps: r.gaps! }]));
  const back = got.parts[0]!.tapeBack!;
  const lostReads = 50 * 100 + 25 * 100;
  assert.ok(back.r <= lostReads && back.r > lostReads - TAPE_ROWS, `补回 ${back.r}, 丢的 ${lostReads}, 尾巴不到 ${TAPE_ROWS}`);
  // meter 是落库那一行写本身 (落库后才并入计量, 库里那份不含它, 丢了也该补回)
  assert.deepEqual(back.by.map((x) => x.entry), ["POST /api/v1/ctx/send · cli", "alarm cloud-agent", "meter"], "按入口, 落库前的 GET /boot 不在里面");
  assert.equal(back.by[0]!.r, 5_000);
  assert.equal(back.by[0]!.n, 50);
  assert.deepEqual(Object.keys(back.hours), [String(T0)]);
});

test("没绑 WAE 或查询失败: 报表照出, 不带补回, 失败原因单列 (#1749)", async () => {
  const p: CfSqlPart = { name: "主 Hub", wakes: 1, rowsRead: 1, rowsWritten: 0, gaps: [{ from: T0, to: T0 + M }], tape: "hub" };
  assert.deepEqual((await tapeBack([p], undefined)).parts, [p]);
  const bad = await tapeBack([p], async () => Promise.reject(new Error("WAE 查询 403")));
  assert.equal(bad.error, "WAE 查询 403");
  assert.equal(bad.parts[0]!.tapeBack, undefined);
});

test("一次查询带所有实例的所有丢段 (#1749)", () => {
  const sql = tapeSql([{ index: "hub", gaps: [{ from: 1, to: 2 }, { from: 5, to: 9 }] }, { index: "hxoa-watch", gaps: [{ from: 3, to: 4 }] }]);
  assert.match(sql, /FROM hx_aioa_meter WHERE \(index1 = 'hub' AND double1 > 1 AND double1 < 2\) OR \(index1 = 'hub' AND double1 > 5 AND double1 < 9\) OR \(index1 = 'hxoa-watch' AND double1 > 3 AND double1 < 4\)/);
});

// #1663 的 13 时形状: 账单 48,163, 计量 34,880, 两段丢段, lost 封顶 13,283
const bk = (min: number, r: number, w = 0): BilledBucket => ({ at: T0 + min * M, r, w, d: 0 });
const buckets = [bk(0, 12_000, 200), bk(15, 12_000, 150), bk(30, 13_219, 175), bk(45, 10_944, 214)];
const obj = { ns: "n", cls: "Hub", id: "a", rowsRead: 48_163, rowsWritten: 739, duration: 1, buckets };
const gaps = [{ from: T0 + 69_000, to: T0 + 10 * M + 48_000 }, { from: T0 + 21 * M + 21_000, to: T0 + 38 * M + 2_000 }];
const hour: CfSqlHour = { at: T0, wakes: 22, rowsRead: 34_880, rowsWritten: 384, entries: {}, rows: [] };
const at = { at: T0 + 90 * M, billAt: T0 + 90 * M, granular: true };
const withBack = (r: number, w: number): CfSqlPart => ({
  name: "主 Hub", wakes: 22, rowsRead: 34_880, rowsWritten: 384, since: T0 - 5 * 3_600_000, gaps, tape: "hub",
  tapeBack: { points: 9, r, w, ms: 1000, hours: { [String(T0)]: { r, w } }, by: [{ entry: "POST /api/v1/ctx/send · cli", n: 40, r: r - 1000, w, ms: 900 }, { entry: "alarm cloud-agent", n: 3, r: 1000, w: 0, ms: 100 }] },
});

test("对账: 残差里能从流水补回的记 lostBack 与按入口 lostBy, lost 只剩尾巴, 解释率算进补回 (#1749)", () => {
  const c = coverOf({ billed: [{ name: "主 Hub", o: obj, status: "metered" }], parts: [withBack(13_000, 300)], hours: [hour], ...at });
  assert.deepEqual(c.lost, { r: 283, w: 55 }, "改前 13,283 / 355");
  assert.deepEqual(c.lostBack, { r: 13_000, w: 300 });
  assert.deepEqual(c.hourly[0]?.lost, { r: 283, w: 55 });
  assert.deepEqual(c.hourly[0]?.lostBack, { r: 13_000, w: 300 });
  assert.equal(c.lostBy?.[0]?.entry, "POST /api/v1/ctx/send · cli");
  assert.deepEqual(c.lostIn, { r: 37_219 - 13_283, w: 525 - 355 }, "lostIn 口径不变");
});

test("流水比残差多 (流水里有落在后一小时的): 补回封顶到残差, lost 为 0 (#1749)", () => {
  const c = coverOf({ billed: [{ name: "主 Hub", o: obj, status: "metered" }], parts: [withBack(20_000, 900)], hours: [hour], ...at });
  assert.deepEqual(c.lost, { r: 0, w: 0 });
  assert.deepEqual(c.lostBack, { r: 13_283, w: 355 });
});
