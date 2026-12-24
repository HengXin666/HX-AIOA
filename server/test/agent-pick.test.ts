import assert from "node:assert/strict";
import { test } from "node:test";
import { dispatchPickCore, dispatchStats, pickTier, PICK_TIER, rankDispatch, type PickRow } from "@hx-aioa/protocol";

// #1158 派活选人 (切点 ctx.dispatch.pick 的 core): 已接入空闲有额度 > 已接入额度未知 > 未使用有额度 > 未使用额度未知; 忙与额度用完的不进; 名字不参与
const R = (agentId: string, x: Partial<PickRow> = {}): PickRow & { name: string } => ({ gateway: "gw", agentId, name: `名字-${agentId}`, busy: false, ...x });

test("分档: 已接入优先, 同档剩得多的在前, 一样多保持原顺序", () => {
  const list = [R("fresh90", { quotaLeft: 90 }), R("att30", { attached: true, quotaLeft: 30 }), R("attUnknown", { attached: true }), R("att80", { attached: true, quotaLeft: 80 }), R("freshUnknown"), R("fresh90b", { quotaLeft: 90 })];
  assert.deepEqual(rankDispatch(list).map((a) => a.agentId), ["att80", "att30", "attUnknown", "fresh90", "fresh90b", "freshUnknown"]);
  assert.equal(pickTier(R("x", { attached: true, quotaLeft: 1 })), PICK_TIER.attachedQuota);
});

test("忙的和额度用完 (剩 0) 的不进; 统计分开数", () => {
  const list = [R("busy", { attached: true, busy: true, quotaLeft: 99 }), R("out", { attached: true, quotaLeft: 0 }), R("ok", { quotaLeft: 10 }), R("unknown")];
  const r = dispatchPickCore(list);
  assert.deepEqual(r.pick.map((a) => a.agentId), ["ok", "unknown"]);
  assert.deepEqual(r.stats, { total: 4, attached: 2, idle: 3, idleWithQuota: 1, quotaOut: 1, busy: 1 });
  assert.deepEqual(dispatchStats([]), { total: 0, attached: 0, idle: 0, idleWithQuota: 0, quotaOut: 0, busy: 0 });
});

test("名字不参与: 换名字排序不变", () => {
  const a = [R("a", { attached: true, quotaLeft: 50 }), R("b", { quotaLeft: 99 })];
  const b = a.map((x, i) => ({ ...x, name: `另一个职位-${i}` }));
  assert.deepEqual(rankDispatch(a).map((x) => x.agentId), rankDispatch(b).map((x) => x.agentId));
});
