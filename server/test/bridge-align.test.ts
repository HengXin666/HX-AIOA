import assert from "node:assert/strict";
import { test } from "node:test";
import { BRIDGE_POLL_MS, fireBridge, watchBridge, type BridgeWatch } from "../src/cloud-agent/bridge-watch";
import { normalizeMessage } from "../src/cloud-agent/render";
import { WAKE_GRID_MS, WatchStore, alignWake } from "../src/cloud-agent/watch";

// DO 时长: 几个回合在盯时取会话的时刻对齐到同一个 60 秒刻度, 一次唤醒取完; 只有一个回合时照原节奏
const T = 1_800_000_000_000; // 正好在刻度上

test("alignWake: 向上取整到 60 秒刻度 (最多晚 60 秒), 刻度后 5 秒内且还在 now 之后的取这个刻度, 正在刻度上不动", () => {
  assert.equal(alignWake(T, T - 1), T);
  assert.equal(alignWake(T + 1, T - 30_000), T, "闹钟晚到一点算出的下一次不推到再下一分钟");
  assert.equal(alignWake(T + 5_000, T - 30_000), T);
  assert.equal(alignWake(T + 5_001, T - 30_000), T + WAKE_GRID_MS);
  assert.equal(alignWake(T + 1, T + 1), T + WAKE_GRID_MS, "刻度已过 now 时不往回取");
  assert.equal(alignWake(T + 59_999, T), T + WAKE_GRID_MS);
});

function rig() {
  const alarms: Record<string, number> = {};
  const core = { ctx: { bridgeLive: () => true, bridgeDoing: async () => true } };
  const ctx = { core: () => core, timers: { set: async (n: string, t: number) => void (alarms[n] = t), clear: async (n: string) => void delete alarms[n] } } as never;
  const store = new WatchStore<BridgeWatch>();
  const list = [normalizeMessage({ id: "m1", role: "user", text: "转发", createdAt: 1 }), normalizeMessage({ id: "r0", role: "assistant", text: "首段", createdAt: 2 })];
  let inFlight = 0;
  const seen = { max: 0, calls: 0 };
  const svc = {
    messages: async () => {
      seen.calls++;
      seen.max = Math.max(seen.max, ++inFlight);
      await new Promise((r) => setTimeout(r, 20));
      inFlight--;
      return list;
    },
  } as never;
  const watch = (mid: string, now: number, session = mid) => watchBridge(store, ctx, { uid: "u", gateway: "gw", mid, agentId: "a", accountId: "acc", projectId: session, cur: "r0", seen: now }, now);
  return { alarms, ctx, store, svc, seen, watch };
}

test("只有一个回合: 下次取会话照原节奏 (不对齐)", async () => {
  const r = rig();
  await r.watch("m1", T + 7_000);
  assert.equal(r.store.list()[0]!.next, T + 7_000 + BRIDGE_POLL_MS);
});

test("几个回合在盯: 下次都落在同一刻度, 一次唤醒取完, 同一会话只取一次", async () => {
  const r = rig();
  await r.watch("m1", T + 7_000, "p1");
  await r.watch("m2", T + 23_000, "p2");
  await r.watch("m3", T + 41_000, "p2");
  const due = r.store.list().map((w) => w.next);
  assert.deepEqual(due, [T + 7_000 + BRIDGE_POLL_MS, T + 2 * WAKE_GRID_MS, T + 2 * WAKE_GRID_MS], "第二个起对齐 (最多晚 60 秒)");
  // 第一个回合先醒一次; 60 秒内到期的 m2, m3 这次一起走 (#1974), 之后都落到同一刻度上
  await fireBridge(() => r.svc, r.store, r.ctx, T + 67_000);
  assert.equal(r.seen.calls, 2, "m1 一次, m2 与 m3 同一会话只取一次");
  assert.deepEqual(new Set(r.store.list().map((w) => w.next)), new Set([T + 3 * WAKE_GRID_MS]));
  assert.equal(r.alarms["cloud-agent:bridge"], T + 3 * WAKE_GRID_MS, "原来 m2, m3 那一刻 (T + 2 刻度) 不用再醒");
  r.seen.calls = 0;
  r.seen.max = 0;
  await fireBridge(() => r.svc, r.store, r.ctx, T + 3 * WAKE_GRID_MS);
  assert.equal(r.seen.calls, 2, "三个回合同一刻醒: p1 与 p2 各取一次");
  assert.deepEqual(new Set(r.store.list().map((w) => w.next)), new Set([T + 4 * WAKE_GRID_MS]));
  assert.equal(r.alarms["cloud-agent:bridge"], T + 4 * WAKE_GRID_MS);
});
