import assert from "node:assert/strict";
import { test } from "node:test";
import { TIMER_FOLLOW } from "../src/cloud-agent/watch";
import { cloudAgentPlugin } from "../src/cloud-agent/plugin";
import { Timers } from "../src/timers";

// #1610: 定时表 KV 写。改前 (main 8462ea0) 同一路径量得: 跟进 arm 1 行, 闹钟到点删旧 1 行 + 排下一次 1 行; 别的硬定时到点重排 2 行
const BEFORE = { arm: 1, followFire: 2, hardRearm: 2 };

// DO 的持久部分: KV 与闹钟本体回收后还在, 计写
function doStorage() {
  const kv = new Map<string, unknown>();
  let alarm: number | null = null;
  const n = { kv: 0, setAlarm: 0 };
  const storage = {
    get: async (k: string) => structuredClone(kv.get(k)),
    put: async (k: string, v: unknown) => void (n.kv++, kv.set(k, structuredClone(v))),
    delete: async (k: string) => void (n.kv++, kv.delete(k)),
    getAlarm: async () => alarm,
    setAlarm: async (t: number) => void (n.setAlarm++, (alarm = t)),
    deleteAlarm: async () => void (alarm = null),
  } as unknown as DurableObjectStorage;
  return { storage, n, alarm: () => alarm, kv };
}

const soft = cloudAgentPlugin.timer?.soft ?? [];
const timersOf = (storage: DurableObjectStorage) => {
  const t = new Timers(storage);
  t.declareSoft(soft);
  return t;
};

test("云 Agent 跟进定时是软定时: arm 与到点排下一次不写定时表, 闹钟照常设在到期时刻", async () => {
  assert.ok(soft.includes(TIMER_FOLLOW));
  const d = doStorage();
  const t = timersOf(d.storage);
  await t.set(TIMER_FOLLOW, 10_000, true);
  assert.equal(d.n.kv, 0, `arm 改前 ${BEFORE.arm} 行`);
  assert.equal(d.alarm(), 10_000);
  await t.set(TIMER_FOLLOW, 20_000, true);
  assert.equal(d.alarm(), 10_000, "已排了更早的不推迟");
  const ran: string[] = [];
  await t.drain(10_000, async (name) => {
    ran.push(name);
    await t.set(TIMER_FOLLOW, 40_000);
  });
  assert.ok(ran.includes(TIMER_FOLLOW));
  assert.equal(d.n.kv, 0, `到点删旧排新改前 ${BEFORE.followFire} 行`);
  assert.equal(d.alarm(), 40_000, "下一次跟进照常设闹钟");
  assert.equal(d.n.setAlarm, 2);
});

test("实例回收后跟进不丢: 闹钟本体还在, 到点冷实例探一次跟进; 别的定时只许把闹钟提前", async () => {
  const d = doStorage();
  await timersOf(d.storage).set(TIMER_FOLLOW, 30_000);
  const cold = timersOf(d.storage);
  await cold.set("todo", 90_000);
  assert.equal(d.alarm(), 30_000, "冷实例不把跟进那次推后");
  const ran: string[] = [];
  await cold.drain(30_000, async (name) => void ran.push(name));
  assert.ok(ran.includes(TIMER_FOLLOW), "冷实例到点照样跟进");
  assert.ok(!ran.includes("todo"));
  assert.equal(d.alarm(), 90_000);
});

test("硬定时到点重排: 删旧与排新合成一次写; 没变不写", async () => {
  const d = doStorage();
  const t = timersOf(d.storage);
  await t.set("files:migrate", 1_000);
  await t.set("todo", 50_000);
  d.n.kv = 0;
  await t.drain(1_000, async (name) => {
    if (name === "files:migrate") await t.set("files:migrate", 11_000);
  });
  assert.equal(d.n.kv, 1, `改前 ${BEFORE.hardRearm} 行`);
  assert.deepEqual(d.kv.get("timers"), { "files:migrate": 11_000, todo: 50_000 });
  assert.equal(d.alarm(), 11_000);
  d.n.kv = 0;
  await t.drain(5_000, async () => undefined);
  assert.equal(d.n.kv, 0, "没有到期的硬定时不写");
  await t.drain(11_000, async () => undefined);
  assert.equal(d.n.kv, 1, "到期不重排: 删一次");
  assert.deepEqual(d.kv.get("timers"), { todo: 50_000 });
});

test("run 抛错: 到期的仍删掉 (同改前), 闹钟照常设", async () => {
  const d = doStorage();
  const t = timersOf(d.storage);
  await t.set("a", 1_000);
  await t.set("b", 9_000);
  await assert.rejects(t.drain(1_000, async () => { throw new Error("x"); }));
  assert.deepEqual(d.kv.get("timers"), { b: 9_000 });
  assert.equal(d.alarm(), 9_000);
});

test("闹钟计量入口名 (#1676): 声明过的软定时记全名, 分得清同一插件的几个闹钟; 带 id 的只记前缀, 种类有界", () => {
  const t = new Timers({} as DurableObjectStorage);
  t.declareSoft([TIMER_FOLLOW, "cloud-agent:bridge"]);
  assert.equal(t.labelOf(TIMER_FOLLOW), "cloud-agent:follow");
  assert.equal(t.labelOf("cloud-agent:bridge"), "cloud-agent:bridge");
  assert.equal(t.labelOf("card:abc123"), "card");
  assert.equal(t.labelOf("fallback"), "fallback");
});
