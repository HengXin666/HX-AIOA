import assert from "node:assert/strict";
import { test } from "node:test";
import { SETTLE_MS, Timers } from "../src/timers";

// #1961: 闹钟只提前不推后, 往后推的改写在请求收尾 (settle) 或闹钟到点时合成一次。改前 = 最早到期一变就 setAlarm (下面 ref 照改前算)
const SOFT = ["cloud-agent:bridge", "cloud-agent:follow"];

function doStorage() {
  const kv = new Map<string, unknown>();
  let alarm: number | null = null;
  const n = { setAlarm: 0 };
  const storage = {
    get: async (k: string) => structuredClone(kv.get(k)),
    put: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)),
    delete: async (k: string) => void kv.delete(k),
    getAlarm: async () => alarm,
    setAlarm: async (t: number) => void (n.setAlarm++, (alarm = t)),
    deleteAlarm: async () => void (alarm = null),
  } as unknown as DurableObjectStorage;
  return { storage, n, alarm: () => alarm, fired: () => void (alarm = null) };
}

// 改前的写法: 最早到期变了就改写闹钟, 清空就删
class Ref {
  due = new Map<string, number>();
  alarm: number | null = null;
  writes = 0;
  sync(): void {
    const next = Math.min(...this.due.values());
    if (!Number.isFinite(next)) this.alarm = null;
    else if (this.alarm !== next) (this.alarm = next), this.writes++;
  }
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

// 一只假 DO: 请求到来前先让到点的闹钟响 (CF 触发时已清掉闹钟), 请求收尾调 settle
async function simulate(seed: number) {
  const r = rng(seed);
  const d = doStorage();
  const t = new Timers(d.storage);
  t.declareSoft(SOFT);
  for (const n of SOFT) await t.clear(n);
  const ref = new Ref();
  const due = new Map<string, number>();
  const late: string[] = [];
  let wakes = 0;
  let now = 1_000_000;
  const fire = async (at: number) => {
    d.fired();
    wakes++;
    await t.drain(at, async (name) => {
      const want = due.get(name);
      // 不变迟: 到期的名字恰在到期那一刻跑 (闹钟从不晚于最早到期)
      if (want !== undefined && want !== at) late.push(`${name} 该 ${want} 实 ${at}`);
      due.delete(name);
    });
    for (const [k, v] of [...ref.due]) if (v <= at) ref.due.delete(k);
    ref.sync();
  };
  const names = [...SOFT, "todo_remind", "agg:x", "prompt:1"];
  for (let i = 0; i < 400; i++) {
    const at = now + Math.floor(r() * 40_000);
    for (;;) {
      const a = d.alarm();
      if (a === null || a > at) break;
      await fire(a);
    }
    now = at;
    const name = names[Math.floor(r() * names.length)]!;
    if (r() < 0.3) {
      await t.clear(name);
      due.delete(name);
      ref.due.delete(name);
    } else {
      const when = now + 1_000 + Math.floor(r() * 300_000);
      await t.set(name, when);
      due.set(name, when);
      ref.due.set(name, when);
    }
    ref.sync();
    await t.settle(now);
    const min = Math.min(...due.values());
    if (Number.isFinite(min)) assert.ok(d.alarm() !== null && d.alarm()! <= min, `第 ${i} 步: 闹钟 ${d.alarm()} 晚于最早到期 ${min}`);
  }
  return { late, writes: d.n.setAlarm, refWrites: ref.writes, wakes };
}

test("#1961 随机设/清: 闹钟从不晚于最早到期, 到期的恰在到期时跑; setAlarm 比改前少", async () => {
  let w = 0, rw = 0;
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const out = await simulate(seed);
    assert.deepEqual(out.late, [], `seed ${seed} 有变迟的`);
    w += out.writes;
    rw += out.refWrites;
  }
  console.log(`# 量化 #1961 随机序列 setAlarm: 改前 ${rw} → 改后 ${w}`);
  assert.ok(w < rw, `合批后 setAlarm ${w} 应少于改前 ${rw}`);
});

// 一回合的盯梢软定时 (bridge-watch): 转发设 90 秒开工确认, run.started 推到 29.5 分钟, 首条回调交 hxoad 推到 31 分钟, 落定清掉
const S = 1000, MIN = 60 * S;
async function turn(finishAt: number) {
  const d = doStorage();
  const t = new Timers(d.storage);
  t.declareSoft(SOFT);
  await t.clear("cloud-agent:follow");
  const t0 = 10_000_000;
  const ref = new Ref();
  const step = async (now: number, due: number | null) => {
    const a = d.alarm();
    if (a !== null && a <= now) {
      d.fired();
      await t.drain(a, async () => undefined);
    }
    if (due === null) await t.clear("cloud-agent:bridge");
    else await t.set("cloud-agent:bridge", due);
    if (due === null) ref.due.delete("b");
    else ref.due.set("b", due);
    ref.sync();
    await t.settle(now);
    if (due !== null) assert.ok(d.alarm() !== null && d.alarm()! <= due, "闹钟不晚于这一回合的下一次");
  };
  await step(t0, t0 + 90 * S);
  await step(t0 + 3 * S, t0 + 29.5 * MIN);
  await step(t0 + 40 * S, t0 + 40 * S + 31 * MIN);
  // 回合进行中别的请求照常来 (主 Hub 忙时每几秒就有一个), 每个收尾都 settle
  for (let x = t0 + 45 * S; x < t0 + finishAt; x += 15 * S) {
    const a = d.alarm();
    if (a !== null && a <= x) {
      d.fired();
      await t.drain(a, async () => undefined);
    }
    await t.settle(x);
  }
  await step(t0 + finishAt, null);
  return { writes: d.n.setAlarm, ref: ref.writes, alarm: d.alarm() };
}

test("#1961 一回合 setAlarm: 快回合 (1 分钟内落定) 3 → 1, 慢回合 3 → 2 (开工确认到点前 30 秒内补写一次), 落定后没有闹钟", async () => {
  const fast = await turn(55 * S);
  const slow = await turn(10 * MIN);
  console.log(`# 量化 #1961 一回合 setAlarm: 快回合 ${fast.ref} → ${fast.writes}, 慢回合 ${slow.ref} → ${slow.writes}`);
  assert.deepEqual([fast.ref, fast.writes, fast.alarm], [3, 1, null]);
  assert.deepEqual([slow.ref, slow.writes, slow.alarm], [3, 2, null]);
});

test("#1961 提前的当场写; 推后的不写, settle 只在旧闹钟 SETTLE_MS 内补写; 闹钟到点收尾照旧对齐", async () => {
  const d = doStorage();
  const t = new Timers(d.storage);
  await t.set("todo_remind", 100_000);
  assert.equal(d.alarm(), 100_000);
  await t.set("todo_remind", 50_000);
  assert.equal(d.alarm(), 50_000, "提前当场写");
  await t.set("todo_remind", 200_000);
  assert.equal(d.alarm(), 50_000, "推后先不写");
  await t.settle(50_000 - SETTLE_MS - 1);
  assert.equal(d.alarm(), 50_000, "离旧闹钟还远, 不补写");
  await t.settle(50_000 - SETTLE_MS);
  assert.equal(d.alarm(), 200_000, "旧闹钟快到了, 按最早到期补写");
  assert.equal(d.n.setAlarm, 3);
  await t.set("todo_remind", 300_000);
  // 实例没等到补写: 旧闹钟到点白醒一次, 没到期的不跑, 闹钟对齐到真正的最早到期
  d.fired();
  const ran: string[] = [];
  await t.drain(200_000, async (n) => void ran.push(n));
  assert.deepEqual(ran, []);
  assert.equal(d.alarm(), 300_000);
  await t.clear("todo_remind");
  assert.equal(d.alarm(), null, "清空照旧删闹钟");
});
