import { test } from "node:test";
import assert from "node:assert/strict";
import { BRIDGE_PUSH_POLL_MS, bridgeSeed } from "../src/cloud-agent/bridge-watch";

const NOW = 1_800_000_000_000;
const row = (x: Record<string, unknown>) => ({ gid: "g1", seq: 1, room: "r1", gateway: "gw", mid: "m1", state: "watching", reason: "", at: NOW - 60_000, done: 0, turn: "m1", ...x }) as never;

test("#23111 冷行: 逐条回调的网关只留最近回音后 5 分钟兜底, 不再每次冷唤醒马上取; 旧网关照旧马上取", () => {
  const push = () => ({ uid: "u", agentId: "a1", push: true });
  const [recent] = bridgeSeed([row({ done: NOW - 30_000 })], push, NOW);
  assert.equal(recent!.cold, true);
  assert.equal(recent!.next, NOW - 30_000 + BRIDGE_PUSH_POLL_MS, "最近 30 秒有回音: 回调会来叫醒, 兜底在回音后 5 分钟");
  assert.equal(recent!.poll, recent!.next);
  const [stale] = bridgeSeed([row({ done: NOW - 10 * 60_000 })], push, NOW);
  assert.equal(stale!.next, NOW, "安静超过 5 分钟: 马上取 (同改前), 一直回收也饿不着");
  const [old] = bridgeSeed([row({ done: NOW - 30_000 })], () => ({ uid: "u", agentId: "a1" }), NOW);
  assert.equal(old!.next, NOW, "旧网关只能取: 同改前马上取");
});
