import assert from "node:assert/strict";
import { test } from "node:test";
import { dispatchPickCore, dispatchStats, pickTier, PICK_TIER, quotaRoom, rankDispatch, type CtxQuotaMeter, type PickRow } from "@hx-aioa/protocol";

// #1158 派活选人 (切点 ctx.dispatch.pick 的 core): 已接入空闲有额度 > 未使用有额度; 忙, 额度用完, 已用超过 85%, 额度读不出 (#1495) 的不进; 名字不参与
const R = (agentId: string, x: Partial<PickRow> = {}): PickRow & { name: string } => ({ gateway: "gw", agentId, name: `名字-${agentId}`, busy: false, ...x });

test("分档: 已接入优先, 同档剩得多的在前, 一样多保持原顺序", () => {
  const list = [R("fresh90", { quotaLeft: 90 }), R("att30", { attached: true, quotaLeft: 30 }), R("attUnknown", { attached: true }), R("att80", { attached: true, quotaLeft: 80 }), R("freshUnknown"), R("fresh90b", { quotaLeft: 90 })];
  assert.deepEqual(rankDispatch(list).map((a) => a.agentId), ["att80", "att30", "fresh90", "fresh90b"]);
  assert.equal(pickTier(R("x", { attached: true, quotaLeft: 15 })), PICK_TIER.attachedSmall, "已用正好 85% 还能派");
});

// #1589: 75k 小账号满额 (剩 100%) 也排在用过一点的 8M 后面; 只剩小额度时照样可派, 但档写明小额度
const M = (daily: number, used = 0): CtxQuotaMeter[] => [{ label: "今日额度", used, limit: daily, unit: "token" }, { label: "周期额度", used, limit: daily * 5, unit: "token" }];
test("额度总量分档: 充足的在前, 小额度和只有百分比的在后, 同档剩余 token 多的在前", () => {
  const list = [
    R("small1", { quotaLeft: 100, quotaMeters: M(75_000) }),
    R("small2", { quotaLeft: 100, quotaMeters: M(75_000) }),
    R("big8", { quotaLeft: 90, quotaMeters: M(8_000_000, 800_000) }),
    R("pctOnly", { quotaLeft: 100, quotaMeters: [{ label: "本周", used: 0, limit: 100, unit: "percent" }] }),
    R("big16", { quotaLeft: 100, quotaMeters: M(16_000_000) }),
    R("attSmall", { attached: true, quotaLeft: 100, quotaMeters: M(75_000) }),
    R("attBig", { attached: true, quotaLeft: 50, quotaMeters: M(8_000_000, 4_000_000) }),
  ];
  assert.deepEqual(rankDispatch(list).map((a) => a.agentId), ["attBig", "big16", "big8", "attSmall", "small1", "small2", "pctOnly"]);
  assert.equal(quotaRoom(list[2]!), 7_200_000);
  assert.equal(quotaRoom(list[3]!), undefined, "只有百分比读不出总量");
  assert.equal(pickTier(list[0]!), PICK_TIER.freshSmall);
  assert.equal(pickTier(R("edge", { quotaLeft: 15, quotaMeters: M(8_000_000, 6_800_000) })), PICK_TIER.freshAmple, "8M 用到 85% 还剩 1.2M 算充足");
});

test("只剩小额度时照样派, 档是小额度; 额度未知与已用超过 85% 仍不派", () => {
  const list = [R("unknown"), R("low", { quotaLeft: 10, quotaMeters: M(8_000_000, 7_200_000) }), R("small", { quotaLeft: 100, quotaMeters: M(75_000) })];
  const r = dispatchPickCore(list);
  assert.deepEqual(r.pick.map((a) => [a.agentId, pickTier(a)]), [["small", PICK_TIER.freshSmall]]);
});

test("忙的和额度用完 (剩 0) 的不进; 统计分开数", () => {
  const list = [R("busy", { attached: true, busy: true, quotaLeft: 99 }), R("out", { attached: true, quotaLeft: 0 }), R("ok", { quotaLeft: 40 }), R("low", { attached: true, quotaLeft: 14 }), R("unknown")];
  const r = dispatchPickCore(list);
  assert.deepEqual(r.pick.map((a) => a.agentId), ["ok"], "已用超过 85% 与额度未知的不自动选");
  assert.deepEqual(r.stats, { total: 5, attached: 3, idle: 4, idleWithQuota: 1, quotaOut: 1, quotaLow: 1, quotaUnknown: 1, busy: 1, working: 0, pending: 0, reusable: 0 });
  assert.deepEqual(dispatchStats([]), { total: 0, attached: 0, idle: 0, idleWithQuota: 0, quotaOut: 0, quotaLow: 0, quotaUnknown: 0, busy: 0, working: 0, pending: 0, reusable: 0 });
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
  assert.deepEqual([r.stats.working, r.stats.pending, r.stats.reusable], [1, 1, 1]);
});
