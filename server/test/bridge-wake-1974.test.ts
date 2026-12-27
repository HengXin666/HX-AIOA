import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_BRIDGE_START_MS } from "@hx-aioa/protocol";
import { TIMER_BRIDGE, fireBridge, wakeWhy, type BridgeWatch } from "../src/cloud-agent/bridge-watch";
import { normalizeMessage } from "../src/cloud-agent/render";
import { WatchStore } from "../src/cloud-agent/watch";

// #1974: 盯梢闹钟一次唤醒带走 60 秒内到期的盯梢行 (pre 截止不提前), 闹钟按原因记计量后缀
const T = 1_800_000_000_000;
const base = { uid: "u", gateway: "gw", agentId: "a", accountId: "acc", projectId: "p", cur: "r0", seen: T, tries: 0, errors: 0 };

function rig() {
  const alarms: Record<string, number> = {};
  const labels: string[] = [];
  const asked: string[] = [];
  const core = { ctx: { bridgeLive: () => true, bridgeDoing: async () => true, bridgeOpen: () => true }, meter: { relabel: (e: string) => void labels.push(e), as: () => undefined }, users: { ownerId: () => "u" } };
  const ctx = { core: () => core, timers: { set: async (n: string, t: number) => void (alarms[n] = t), clear: async (n: string) => void delete alarms[n] } } as never;
  const store = new WatchStore<BridgeWatch>();
  const list = [normalizeMessage({ id: "m1", role: "user", text: "转发", createdAt: 1 }), normalizeMessage({ id: "r0", role: "assistant", text: "首段", createdAt: 2 })];
  const svc = { messages: async (_g: string, _a: string, scope: { projectId?: string }) => (asked.push(scope.projectId ?? ""), list) } as never;
  return { alarms, labels, asked, ctx, store, svc };
}

test("60 秒内到期的取会话 / 兜底这次一起走, 等回调的 pre 截止不提前", async () => {
  const r = rig();
  r.store.put({ ...base, id: "gw:m1", mid: "m1", projectId: "p1", poll: T, next: T });
  r.store.put({ ...base, id: "gw:m2", mid: "m2", projectId: "p2", vps: "c1", vpsUntil: T + 40_000, poll: T + 40_000, next: T + 40_000 });
  r.store.put({ ...base, id: "gw:m3", mid: "m3", projectId: "p3", poll: T + 61_000, next: T + 61_000 });
  r.store.put({ ...base, id: "gw:m4", mid: "m4", cur: "", pre: true, start: T + 30_000, next: T + 30_000 });
  await fireBridge(() => r.svc, r.store, r.ctx, T);
  assert.deepEqual(r.asked.sort(), ["p1", "p2"], "m1 到期, m2 的兜底 40 秒后到期一起取; m3 61 秒后不带");
  const m = (id: string) => r.store.list().find((w) => w.id === id)!;
  assert.equal(m("gw:m4").next, T + 30_000, "开工确认照旧准时");
  assert.equal(m("gw:m4").start, T + 30_000);
  assert.ok(m("gw:m2").vpsUntil! >= T + 40_000 + 31 * 60_000, "兜底按它自己的到期时刻续 31 分钟");
  assert.equal(r.alarms[TIMER_BRIDGE], T + 30_000);
  assert.deepEqual(r.labels, [`alarm ${TIMER_BRIDGE} · 轮询`]);
});

test("计量后缀: 按最早到期那一行的原因", () => {
  const w = (x: Partial<BridgeWatch>): BridgeWatch => ({ ...base, id: "gw:m", mid: "m", next: T, ...x });
  assert.equal(wakeWhy(w({ pre: true, ack: T, start: T + CTX_BRIDGE_START_MS }), T), "未开始");
  assert.equal(wakeWhy(w({ pre: true, start: T }), T), "开工确认");
  assert.equal(wakeWhy(w({ pre: true }), T), "截止前问");
  assert.equal(wakeWhy(w({ pre: true, recheck: true }), T), "复核");
  assert.equal(wakeWhy(w({ cold: true, poll: T }), T), "冷行");
  assert.equal(wakeWhy(w({ kick: true, poll: T }), T), "叫醒");
  assert.equal(wakeWhy(w({ vps: "c1", vpsUntil: T + 600_000, poll: T + 600_000, media: [{ kind: "image", url: "u" } as never], mediaAt: T }), T), "附件");
  assert.equal(wakeWhy(w({ vps: "c1", vpsUntil: T, poll: T }), T), "兜底");
  assert.equal(wakeWhy(w({ poll: T }), T), "轮询");
});
