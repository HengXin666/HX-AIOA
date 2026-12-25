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

class Fake {
  readonly meter: SqlMeter;
  store: DurableObjectStorage;
  constructor(s: DurableObjectStorage, edge: ReturnType<typeof memEdge>) {
    this.meter = new SqlMeter(PERSIST_MS, edge);
    this.store = this.meter.wrap(s);
  }
  async fetch(_req: Request) {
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
  const b = new Fake(counted, edge);
  await Promise.all([b.fetch(new Request("https://x/api/v1/ping")), b.fetch(new Request("https://x/api/v1/ping"))]);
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
  const ping = hours.reduce((n, h) => n + (h.act?.["GET /api/v1/ping"]?.ms ?? 0), 0);
  assert.ok(ping >= 28 && ping < 55, `ping ${ping}`);
  assert.ok((r.ms?.["GET /api/v1/ping"] ?? 0) >= 58);
  assert.ok(sum((h) => h.actMs ?? 0) <= sum((h) => Object.values(h.act ?? {}).reduce((n, x) => n + x.ms, 0)));
  assert.equal(sum((h) => h.alarmW ?? 0), 2);
  // 时长字段跟着原来那行走: 3 次冷唤醒的入口都没到 20 分钟落库点, 一行 KV 都没多写 (只有首次那次落库)
  assert.equal(puts, 1);
  assert.ok(kv.has("sql_meter"));
});
