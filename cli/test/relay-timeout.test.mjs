// #23241 副本答得慢 (超时) 不重问直连谁: 每次重问都唤醒主 Hub, 副本卡住时每条读要多付一次 CF 再白等 15 秒
import assert from "node:assert/strict";
import { test } from "node:test";
import { relayState } from "../src/relay.mjs";

const BASE = "https://vps.example";

function harness() {
  let saved = { hosts: [{ name: "vps", base: BASE }], ttlS: 600, at: 0, miss: {} };
  let t = 1_800_000_000_000;
  let asks = 0;
  let fetches = 0;
  const store = { load: () => saved, save: (r) => (saved = r) };
  const ask = async () => (asks++, { hosts: [{ name: "vps", base: BASE }], ttlS: 600 });
  const slow = async () => {
    fetches++;
    const e = new Error("timeout");
    e.name = "TimeoutError";
    throw e;
  };
  return { st: () => relayState(store, ask, () => t), slow, tick: (ms) => (t += ms), asks: () => asks, fetches: () => fetches, saved: () => saved };
}

test("超时: 记跳过 60 秒, 不让下一个进程重问直连谁; 跳过期间直接回落 backoff, 不再碰副本", async () => {
  const h = harness();
  assert.deepEqual(await h.st().get("/api/v1/ctx/me", {}, 0, h.slow), { why: "timeout" });
  assert.equal(h.asks(), 1, "本档过期, 问一次");
  assert.ok(h.saved().at > 0, "超时不把本档作废");
  assert.ok(h.saved().skip[BASE] > 0);
  h.tick(1_000);
  assert.deepEqual(await h.st().get("/api/v1/ctx/me", {}, 0, h.slow), { why: "backoff" });
  assert.equal(h.asks(), 1, "新进程不重问");
  assert.equal(h.fetches(), 1, "跳过期间不白等副本");
  h.tick(60_000);
  assert.deepEqual(await h.st().get("/api/v1/ctx/me", {}, 0, h.slow), { why: "timeout" });
  assert.equal(h.asks(), 1, "过了跳过期再试副本, 仍不重问");
});

test("连不上 (不是超时) 照旧作废本档, 下次重问直连谁", async () => {
  const h = harness();
  const down = async () => {
    throw new TypeError("fetch failed");
  };
  assert.deepEqual(await h.st().get("/api/v1/ctx/me", {}, 0, down), { why: "unreachable" });
  assert.equal(h.saved().at, 0);
  await h.st().get("/api/v1/ctx/me", {}, 0, down);
  assert.equal(h.asks(), 2);
});
