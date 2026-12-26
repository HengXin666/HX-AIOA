import assert from "node:assert/strict";
import { test } from "node:test";
import { meterHub } from "../src/sql-meter-hub";
import { PERSIST_MS, type Saved, SqlMeter } from "../src/sql-meter";
import { intoActive, unionBeyond } from "../src/sql-meter-hours";
import { memSql } from "./sql";

// #1406 DO 时长计量: 入口活跃按区间并集 (并发不重复), 冷唤醒记触发者且等于恢复计数, 全在原来那行 KV 里, 不多写行

const H = 3_600_000;
const T = Date.parse("2026-12-25T12:00:00Z");
function storage(kv = new Map<string, unknown>()) {
  let alarms = 0;
  const s = { sql: memSql(), get: async (k: string) => structuredClone(kv.get(k)), put: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async () => true, setAlarm: async () => void alarms++, getAlarm: async () => null, deleteAlarm: async () => undefined } as unknown as DurableObjectStorage;
  return { kv, s, alarms: () => alarms };
}
function memEdge() {
  let last: Saved | null = null;
  return { get: async () => structuredClone(last), put: async (_u: string, x: Saved) => void (last = structuredClone(x)) };
}

test("unionBeyond: 重叠区间按并集, floor 之前的不算", () => {
  assert.deepEqual(unionBeyond([{ t0: 0, t1: 10 }, { t0: 5, t1: 15 }, { t0: 20, t1: 25 }], 0), { ms: 20, end: 25 });
  assert.deepEqual(unionBeyond([{ t0: 5, t1: 15 }], 10), { ms: 5, end: 15 });
  assert.deepEqual(unionBeyond([{ t0: 2, t1: 8 }], 10), { ms: 0, end: 10 });
});

test("两个并发入口: 小时并集 = 并集长度, 不是两段相加; 分两批并入也不重复 (#1406)", () => {
  // A [0s, 6s], B [4s, 10s]: 相加 12 秒, 并集 10 秒; A 先跑完先并入, B 后并入
  const hours = intoActive({}, [{ entry: "GET /a", t0: T, t1: T + 6_000, cold: true }]);
  intoActive(hours, [{ entry: "GET /a", t0: T + 4_000, t1: T + 10_000, cold: false }, { entry: "ws msg", t0: T + 4_000, t1: T + 9_000, cold: false }]);
  const h = hours[T]!;
  assert.equal(h.actMs, 10_000);
  // 同一入口两次并发也按并集: GET /a 是 [0, 10s] 10 秒, 不是 12 秒
  assert.equal(h.act!["GET /a"]!.ms, 10_000);
  assert.equal(h.act!["ws msg"]!.ms, 5_000);
  // 省下的重复: 各段相加 6 + 6 + 5 = 17 秒, 按并集只记 10 秒
  assert.equal(6_000 + 6_000 + 5_000 - h.actMs!, 7_000);
  assert.equal(h.cold, 1);
  assert.equal(h.act!["GET /a"]!.c, 1);
});

test("跨整点的入口两个小时各算一段, 冷唤醒只记起点那小时", () => {
  const hours = intoActive({}, [{ entry: "alarm timers", t0: T + H - 2_000, t1: T + H + 3_000, cold: true }]);
  assert.equal(hours[T]!.actMs, 2_000);
  assert.equal(hours[T + H]!.actMs, 3_000);
  assert.equal(hours[T]!.cold, 1);
  assert.equal(hours[T + H]!.cold ?? 0, 0);
});

let waiting: (() => void)[] = [];
const arrive = () => new Promise<void>((r) => { waiting.push(r); if (waiting.length >= 2) (waiting.forEach((f) => f()), (waiting = [])); });

class Fake {
  readonly meter: SqlMeter;
  store: DurableObjectStorage;
  constructor(s: DurableObjectStorage, edge: ReturnType<typeof memEdge>) {
    this.meter = new SqlMeter(PERSIST_MS, edge);
    this.store = this.meter.wrap(s);
  }
  async fetch(_req: Request) {
    // 两个并发请求都进来后再一起等 30ms (栅栏): 冷唤醒恢复会让第二个晚进来几十毫秒, 不等齐就未必重叠
    await arrive();
    await new Promise((r) => setTimeout(r, 30));
    return new Response("ok");
  }
  async alarm() {
    this.meter.relabel("alarm cloud-agent");
    await this.store.setAlarm(Date.now() + 1000);
    await new Promise((r) => setTimeout(r, 20));
  }
}
meterHub(Fake, ["fetch", "alarm"]);

test("经 meterHub: 并发入口活跃并集, 冷唤醒记触发者 (闹钟名), 冷唤醒数 = 恢复计数 = 唤醒, setAlarm 写行单列, 不多写 KV (#1406)", async () => {
  const { s, kv } = storage();
  const edge = memEdge();
  let puts = 0;
  const counted = { ...s, put: async (k: string, v: unknown) => (puts++, s.put(k, v)) } as unknown as DurableObjectStorage;
  Object.setPrototypeOf(counted, Object.getPrototypeOf(s));
  // 三次冷唤醒: 第 1 次闹钟触发, 第 2 次 HTTP 两个并发请求, 第 3 次又是闹钟
  const a = new Fake(counted, edge);
  await a.alarm();
  const w0 = Date.now();
  const b = new Fake(counted, edge);
  await Promise.all([b.fetch(new Request("https://x/api/v1/ping", { headers: { "User-Agent": "Mozilla/5.0" } })), b.fetch(new Request("https://x/api/v1/ping", { headers: { "User-Agent": "Mozilla/5.0" } }))]);
  const wall = Date.now() - w0;
  const c = new Fake(counted, edge);
  await c.alarm();
  const r = await c.meter.report();
  const hours = r.hours ?? [];
  const sum = (f: (h: (typeof hours)[number]) => number) => hours.reduce((n, h) => n + f(h), 0);
  const cold = sum((h) => h.cold ?? 0);
  const restores = (r.restores?.edge ?? 0) + (r.restores?.store ?? 0) + (r.restores?.fresh ?? 0);
  assert.equal(cold, 3);
  assert.equal(restores, 3);
  assert.equal(r.wakes, 3);
  const act = (k: string) => hours.reduce((n, h) => n + (h.act?.[k]?.c ?? 0), 0);
  assert.equal(act("alarm cloud-agent"), 2);
  assert.equal(act("GET /api/v1/ping"), 1);
  // 两个并发 30ms 请求: 入口活跃按并集, 远小于两段相加 (墙钟 ms 合计仍是两段相加)
  // 不用绝对上限 (原 < 55ms): 冷唤醒那段从实例出生算起 (#1406), 加上事件循环一卡定时器拖长, 绝对毫秒数不稳 (main 上单跑约一半会红);
  // 要测的是并集不超过这两次请求实际经过的墙钟 (从建实例到都返回), 而两段相加 (两个都等满 30ms) 明显超过并集
  const ping = hours.reduce((n, h) => n + (h.act?.["GET /api/v1/ping"]?.ms ?? 0), 0);
  const both = r.ms?.["GET /api/v1/ping"] ?? 0;
  assert.ok(both >= 58, `两段相加 ${both}`);
  assert.ok(ping >= 28 && ping <= wall + 1, `并集 ${ping}, 墙钟 ${wall}, 两段相加 ${both}`);
  assert.ok(sum((h) => h.actMs ?? 0) <= sum((h) => Object.values(h.act ?? {}).reduce((n, x) => n + x.ms, 0)));
  assert.equal(sum((h) => h.alarmW ?? 0), 2);
  // 时长字段跟着原来那行走: 3 次冷唤醒的入口都没到 20 分钟落库点, 一行 KV 都没多写 (只有首次那次落库)
  assert.equal(puts, 1);
  assert.ok(kv.has("sql_meter"));
});

test("coverOf 时长对账: 账单 GB-s 对 活跃并集 × 0.125 GB, 空转按冷唤醒摊, 前 5 时长入口, 行写残差对闹钟 (#1406)", async () => {
  const { coverOf } = await import("../src/ctx/cf-cover");
  const D = Date.parse("2026-12-25T00:00:00Z");
  const Q = 15 * 60_000;
  // #1405 的量级: 每小时约 85 GB-s (80 次唤醒 × 8.5 秒 × 0.125 GB), 4 个 15 分钟桶
  const buckets = [0, 1, 2].flatMap((h) => [0, 1, 2, 3].map((q) => ({ at: D + h * H + q * Q, r: 100, w: q === 0 ? 30 : 0, d: 85 / 4 })));
  const act = (ms: number, c: number) => ({ ms, c, e: 0 });
  // 前一天带过来的那小时已有时长字段 (上线在它之前), 当天三小时都整
  const hours = [
    { at: D - H, wakes: 1, rowsRead: 0, rowsWritten: 0, entries: {}, rows: [], actMs: 0 },
    ...[0, 1, 2].map((h) => ({ at: D + h * H, wakes: 80, rowsRead: 400, rowsWritten: 10, entries: { "alarm cloud-agent": 20, "GET /api/v1/ping": 60 }, rows: [{ entry: "x", stmt: "s", n: 1, r: 400, w: 10, ret: 1 }],
      act: { "alarm cloud-agent": act(80_000, 20), "GET /api/v1/ping": act(100_000, 60), "ws msg": act(30_000, 0), "rpc mailIn": act(10_000, 0), "cron halfHourly": act(5_000, 0), "rpc kick": act(1_000, 0) }, actMs: 200_000, cold: 80, alarmW: 20 })),
  ];
  const run = (hs: typeof hours) => coverOf({ billed: [{ name: "主 Hub", status: "metered", o: { ns: "n", cls: "Hub", id: "m", rowsRead: 1200, rowsWritten: 90, duration: 255, buckets } }], parts: [{ name: "主 Hub", wakes: 240, rowsRead: 1200, rowsWritten: 30, since: D }], hours: hs, at: D + 3 * H + 40 * 60_000, billAt: D + 3 * H + 40 * 60_000, granular: true }).duration!;
  const d = run(hours);
  assert.equal(d.hours.length, 3);
  assert.equal(d.from, D);
  // 前一小时没有时长字段: 00:00 是上线那小时 (不全), 不进合计
  const fresh = run([{ ...hours[0]!, actMs: undefined }, ...hours.slice(1)] as typeof hours);
  assert.equal(fresh.from, D + H);
  assert.equal(fresh.billedGbs, 170);
  assert.equal(d.billedGbs, 255);
  // 计量 200 秒/小时 × 3 × 0.125 = 75 GB-s, 账单的 29.4%
  assert.equal(d.meteredGbs, 75);
  assert.equal(Math.round(d.ratio * 1000), 294);
  // 空转 = 账单折算 680 秒 - 活跃 200 秒 = 480 秒/小时, 每次冷唤醒 6 秒
  assert.equal(d.idleSec, 1440);
  assert.equal(d.idlePerCold, 6);
  assert.deepEqual(d.top.map((x) => x.entry), ["GET /api/v1/ping", "alarm cloud-agent", "ws msg", "rpc mailIn", "cron halfHourly"]);
  assert.deepEqual(d.top[0], { entry: "GET /api/v1/ping", sec: 300, cold: 180, gbs: 37.5 });
  // 行写残差每小时 30 - 10 = 20, 闹钟触发 20 次, setAlarm 写 20 行
  assert.deepEqual(d.alarm, { w: 60, fires: 60, blindW: 60 });
});
