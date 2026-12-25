import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { RouteInfo } from "@hx-aioa/protocol";
import { FALLBACK_DELAY_MS } from "../src/constants";
import { Pipeline } from "../src/pipeline";
import { EventStore } from "../src/store";
import { memSql } from "./sql";

// 兜底推送改在内存 (CF 省写): 等安卓 ack 这一步不写 KV, 不排 DO 闹钟; 推送仍只经 Pipeline.push
const G1 = "1001";
const HUMAN = { id: "user:u_owner", name: "主人", type: "user" };
const ROUTE: RouteInfo = { action: "push", channels: ["ws", "mipush"] };

function pipe(opt: { android: boolean; hides?: boolean }) {
  const store = new EventStore(memSql(), (fn) => fn());
  const n = { put: 0, delete: 0, setAlarm: 0, deleteAlarm: 0, timers: 0 };
  const m = new Map<string, unknown>();
  const storage = {
    get: async (k: string) => m.get(k),
    put: async (k: string, v: unknown) => (n.put++, void m.set(k, v)),
    delete: async (k: string) => (n.delete++, m.delete(k)),
    setAlarm: async () => void n.setAlarm++,
    deleteAlarm: async () => void n.deleteAlarm++,
    getAlarm: async () => null,
  } as unknown as DurableObjectStorage;
  const sockets = { deliverEv: () => 1, ownerHides: () => !!opt.hides, androidOnline: () => opt.android };
  const config = { rules: async () => [], settings: async () => ({}), tz: async () => "Asia/Shanghai" };
  const timers = { set: async () => void n.timers++ };
  const p = new Pipeline({} as never, storage, store, config as never, {} as never, sockets as never, timers as never);
  const pushes: { count: number; seq: number }[] = [];
  p.ext = { before: (ev) => ev, route: () => undefined, saved() {}, transport: async (job) => (pushes.push({ count: job.count, seq: job.seq }), true), hasTransport: () => true };
  const say = (text: string) => p.fromInput({ kind: "event", channel: G1, data: { title: text, severity: "normal" } } as never, { source: HUMAN, by: "u_owner" } as never, ROUTE);
  const writes = () => n.put + n.delete;
  return { p, n, pushes, say, writes };
}

// 定时回调里是 async 的 runFallback: 拨钟后让微任务跑完
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
const tick = async (ms: number) => {
  mock.timers.tick(ms);
  await flush();
};

function withClock(fn: () => Promise<void>) {
  return async () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
    try {
      await fn();
    } finally {
      mock.timers.reset();
    }
  };
}

test("安卓连着, 1.5 秒内 ack: 不推, 不写 KV, 不排闹钟", withClock(async () => {
  const t = pipe({ android: true });
  const ev = await t.say("开会");
  await tick(500);
  await t.p.onAck(ev.seq);
  await tick(FALLBACK_DELAY_MS);
  assert.equal(t.pushes.length, 0);
  assert.equal(t.writes(), 0);
  assert.equal(t.n.setAlarm, 0);
  assert.equal(t.n.timers, 0);
}));

test("安卓连着, 没 ack: 1.5 秒前不推, 到点推一次, 不写 KV 不排闹钟", withClock(async () => {
  const t = pipe({ android: true });
  await t.say("开会");
  await tick(FALLBACK_DELAY_MS - 1);
  assert.equal(t.pushes.length, 0);
  await tick(1);
  assert.equal(t.pushes.length, 1);
  assert.equal(t.writes(), 0);
  assert.equal(t.n.setAlarm, 0);
  assert.equal(t.n.timers, 0);
}));

test("安卓连着, 3 条都没 ack: 合并成一次推, 条数 3", withClock(async () => {
  const t = pipe({ android: true });
  await t.say("一");
  await tick(300);
  await t.say("二");
  await tick(300);
  const last = await t.say("三");
  await tick(FALLBACK_DELAY_MS * 3);
  assert.deepEqual(t.pushes, [{ count: 3, seq: last.seq }]);
}));

test("安卓没连着: 不等, 立刻推一次, 不写 KV 不排闹钟", withClock(async () => {
  const t = pipe({ android: false });
  await t.say("开会");
  assert.equal(t.pushes.length, 1);
  assert.equal(t.pushes[0]!.count, 1);
  assert.equal(t.writes(), 0);
  assert.equal(t.n.setAlarm, 0);
  assert.equal(t.n.timers, 0);
}));

test("安卓没连着, 连发 3 条: 第一条立刻推, 后两条合并到 1.5 秒末尾推一次, 不再多推", withClock(async () => {
  const t = pipe({ android: false });
  await t.say("一");
  await tick(100);
  await t.say("二");
  await tick(100);
  const last = await t.say("三");
  assert.equal(t.pushes.length, 1);
  await tick(FALLBACK_DELAY_MS);
  assert.equal(t.pushes.length, 2);
  assert.deepEqual(t.pushes[1], { count: 2, seq: last.seq });
  await tick(FALLBACK_DELAY_MS * 5);
  assert.equal(t.pushes.length, 2);
  assert.equal(t.writes(), 0);
  assert.equal(t.n.setAlarm, 0);
}));

test("主人看不到的群: 不推", withClock(async () => {
  for (const android of [true, false]) {
    const t = pipe({ android, hides: true });
    await t.say("别人的单聊");
    await tick(FALLBACK_DELAY_MS * 2);
    assert.equal(t.pushes.length, 0);
  }
}));
