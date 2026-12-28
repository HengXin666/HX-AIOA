import assert from "node:assert/strict";
import { test } from "node:test";
import { CLOUD_AGENT_ACTIVITY_STALE_MS, cloudAgentBusy, gatewayRowsOf, normalizeWorkspace } from "@hx-aioa/protocol";
import { upstreamNow } from "../src/cloud-agent/bridge-watch";

// #2256: 网关快照里几小时前留下的动态 (批量写入的残留) 不算忙, 新的与没带时间的照算
const NOW = 1_798_430_000_000;
const ws = normalizeWorkspace({
  groups: [{ id: "g1", name: "待命" }],
  bots: [
    { id: "old", name: "残留", groupId: "g1", activeAccountId: "a1", activityBusy: true, activityText: "Checking your accounts", lastActivityAt: NOW - CLOUD_AGENT_ACTIVITY_STALE_MS - 1 },
    { id: "new", name: "在做", groupId: "g1", activeAccountId: "a2", activityText: "Using my computer", lastActivityAt: NOW - 60_000 },
    { id: "bare", name: "没时间", groupId: "g1", activeAccountId: "a3", activityBusy: true },
    { id: "idle", name: "空闲", groupId: "g1", activeAccountId: "a4", lastActivityAt: NOW - 60_000 },
  ],
  accounts: {},
});

test("陈旧快照不算忙, 新快照与没带时间的照算", () => {
  const [old, fresh, bare, idle] = ws.agents;
  assert.deepEqual([old, fresh, bare, idle].map((a) => cloudAgentBusy(a!, NOW)), [false, true, true, false]);
  assert.equal(cloudAgentBusy(old!, NOW - 2), true, "同一份快照在时限内照算忙");
});

test("人员池行: 残留的不忙也不标网关来源, 动态文字留着给人看", () => {
  const rows = gatewayRowsOf({ id: "gw", name: "VPS" }, ws, new Set(), undefined, undefined, NOW).rows;
  const old = rows.find((r) => r.agentId === "old")!;
  assert.equal(old.busy, false);
  assert.equal(old.busySource, undefined);
  assert.equal(old.activityAt, undefined);
  assert.deepEqual(rows.filter((r) => r.busy).map((r) => [r.agentId, r.busySource]), [["new", "gateway"], ["bare", "gateway"]]);
});

test("回合截止时网关只剩残留动态, 不再续成排在后面", async () => {
  const stale = normalizeWorkspace({ groups: [], bots: [{ id: "old", name: "残留", groupId: "", activeAccountId: "a1", activityBusy: true, activityText: "Checking your accounts", lastActivityAt: Date.now() - CLOUD_AGENT_ACTIVITY_STALE_MS - 60_000 }], accounts: {} });
  const svc = { messages: async () => [], workspace: async () => stale } as unknown as Parameters<typeof upstreamNow>[0];
  assert.deepEqual(await upstreamNow(svc, { gateway: "gw", agentId: "old", mid: "m1" }, {} as Parameters<typeof upstreamNow>[2]), { live: "", queued: false });
});
