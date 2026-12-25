import assert from "node:assert/strict";
import { test } from "node:test";
import { dispatchPickCore, dispatchStats, pickTier, PICK_TIER, rankDispatch, type PickRow } from "@hx-aioa/protocol";

// #1158 派活选人 (切点 ctx.dispatch.pick 的 core): 已接入空闲有额度 > 未使用有额度; 忙, 额度用完, 已用超过 85%, 额度读不出 (#1495) 的不进; 名字不参与
const R = (agentId: string, x: Partial<PickRow> = {}): PickRow & { name: string } => ({ gateway: "gw", agentId, name: `名字-${agentId}`, busy: false, ...x });

test("分档: 已接入优先, 同档剩得多的在前, 一样多保持原顺序", () => {
  const list = [R("fresh90", { quotaLeft: 90 }), R("att30", { attached: true, quotaLeft: 30 }), R("attUnknown", { attached: true }), R("att80", { attached: true, quotaLeft: 80 }), R("freshUnknown"), R("fresh90b", { quotaLeft: 90 })];
  assert.deepEqual(rankDispatch(list).map((a) => a.agentId), ["att80", "att30", "fresh90", "fresh90b"]);
  assert.equal(pickTier(R("x", { attached: true, quotaLeft: 15 })), PICK_TIER.attachedQuota, "已用正好 85% 还能派");
});

test("忙的和额度用完 (剩 0) 的不进; 统计分开数", () => {
  const list = [R("busy", { attached: true, busy: true, quotaLeft: 99 }), R("out", { attached: true, quotaLeft: 0 }), R("ok", { quotaLeft: 40 }), R("low", { attached: true, quotaLeft: 14 }), R("unknown")];
  const r = dispatchPickCore(list);
  assert.deepEqual(r.pick.map((a) => a.agentId), ["ok"], "已用超过 85% 与额度未知的不自动选");
  assert.deepEqual(r.stats, { total: 5, attached: 3, idle: 4, idleWithQuota: 1, quotaOut: 1, quotaLow: 1, quotaUnknown: 1, busy: 1, working: 0, reusable: 0 });
  assert.deepEqual(dispatchStats([]), { total: 0, attached: 0, idle: 0, idleWithQuota: 0, quotaOut: 0, quotaLow: 0, quotaUnknown: 0, busy: 0, working: 0, reusable: 0 });
});

test("名字不参与: 换名字排序不变", () => {
  const a = [R("a", { attached: true, quotaLeft: 50 }), R("b", { quotaLeft: 99 })];
  const b = a.map((x, i) => ({ ...x, name: `另一个职位-${i}` }));
  assert.deepEqual(rankDispatch(a).map((x) => x.agentId), rankDispatch(b).map((x) => x.agentId));
});

// #1251: 桥接空闲的已接入 Agent 算可复用排最前; 桥接在跑, 待报到, 超时, 异常的不进
test("桥接状态: 空闲可复用, 在跑与卡住的不进", () => {
  const b = (state: "idle" | "working" | "pending" | "timeout" | "error") => ({ id: `ctx_${state}`, name: "职位-甲", room: "1", state, lastActive: 1 });
  const list = [R("fresh", { quotaLeft: 99 }), R("reuse", { attached: true, quotaLeft: 20, bridge: b("idle") }), R("run", { attached: true, quotaLeft: 90, bridge: b("working") }), R("wait", { attached: true, bridge: b("pending") }), R("hang", { attached: true, bridge: b("timeout") })];
  const r = dispatchPickCore(list);
  assert.deepEqual(r.pick.map((a) => a.agentId), ["reuse", "fresh"]);
  assert.deepEqual([r.stats.working, r.stats.reusable], [2, 1]);
});
