import { test } from "node:test";
import assert from "node:assert/strict";
import { IDLE_REPEAT_MS, type CtxIdleScan } from "@hx-aioa/protocol";
import { idleRound } from "../src/ctx/idle-run";
import { idleDue } from "../src/ctx/idle-watch";

// #2299 (调研 D26): 巡检结果没变就不叫醒调度方, 6 小时保底; 变了 (卡点消失后再出现) 马上送
const NOW = 10 * 3_600_000;
const HOUR = 3_600_000;
const it = (key: string) => ({ key, kind: "idle" as const, room: "r1", topic: 1, to: ["ctx:pm"], text: `${key} 没人在干活` });

function harness() {
  const scan: CtxIdleScan = { idleAll: false, items: [] };
  const kv = new Map<string, unknown>();
  let seq = 100;
  const storage = { get: async (k: string) => kv.get(k), put: async (k: string, v: unknown) => void kv.set(k, v) } as never;
  const core = {
    users: { ownerId: () => "u_owner", get: () => ({ name: "Heng_Xin" }) },
    ctx: { store: { grant: (id: string) => (id === "pm" ? { name: "NeKo-PM" } : null), grants: () => [] } },
    pipeline: { fromInput: async () => ({ seq: ++seq }) },
    l2a: { aspects: (p: string) => (p === "ctx.idle.scan" ? [{ plugin: "t", run: async () => scan }] : []) },
  } as never;
  return { scan, storage, core };
}

test("#2299 保底间隔是 6 小时", () => {
  assert.equal(IDLE_REPEAT_MS, 6 * HOUR);
});

test("#2299 idleDue: 键还在且没到保底不送; 这一轮没有的键清掉", () => {
  const r = idleDue([it("a")], { a: NOW - 5 * HOUR, gone: NOW - 60_000 }, NOW);
  assert.deepEqual([r.due, Object.keys(r.sent)], [[], ["a"]]);
  const back = idleDue([it("gone")], r.sent, NOW + 60_000);
  assert.deepEqual(back.due.map((i) => i.key), ["gone"], "消失过的卡点再出现算变了, 马上送");
});

test("#2299 cron: 没变的卡点每半小时一轮都不 @, 6 小时保底再送一次", async () => {
  const h = harness();
  h.scan.items = [it("idle:1:x")];
  assert.equal((await idleRound(h.core, h.storage, NOW)).sent.length, 1);
  for (let n = 1; n < 12; n++) assert.equal((await idleRound(h.core, h.storage, NOW + n * 30 * 60_000)).sent.length, 0, `第 ${n} 轮没变不送`);
  assert.equal((await idleRound(h.core, h.storage, NOW + IDLE_REPEAT_MS)).sent.length, 1, "6 小时保底");
});

test("#2299 cron: 卡点解了再卡上, 不等保底下一轮马上送 (清键要落盘)", async () => {
  const h = harness();
  h.scan.items = [it("idle:1:x")];
  await idleRound(h.core, h.storage, NOW);
  h.scan.items = [];
  assert.equal((await idleRound(h.core, h.storage, NOW + 30 * 60_000)).sent.length, 0);
  h.scan.items = [it("idle:1:x")];
  assert.equal((await idleRound(h.core, h.storage, NOW + 60 * 60_000)).sent.length, 1);
});
