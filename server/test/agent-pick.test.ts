import assert from "node:assert/strict";
import { test } from "node:test";
import { dispatchPickCore, dispatchStats, pickBlock, pickTier, PICK_TIER, quotaBlock, quotaRoom, rankDispatch, type CtxQuotaMeter, type PickRow } from "@hx-aioa/protocol";

// #1158 派活选人 (切点 ctx.dispatch.pick 的 core): 已接入空闲有额度 > 未使用有额度; 忙, 额度用完, 已用超过 85%, 额度读不出 (#1495) 的不进; 名字不参与
// 默认 8M 按量额度 (充足); 要测读不出 / 小额度的显式给 quotaMeters
const BIG: CtxQuotaMeter[] = [{ label: "今日额度", used: 0, limit: 8_000_000, unit: "token" }];
const R = (agentId: string, x: Partial<PickRow> = {}): PickRow & { name: string } => ({ gateway: "gw", agentId, name: `名字-${agentId}`, busy: false, quotaMeters: BIG, ...x });

test("分档: 已接入优先, 同档剩得多的在前, 一样多保持原顺序", () => {
  const list = [R("fresh90", { quotaLeft: 90 }), R("att30", { attached: true, quotaLeft: 30 }), R("attUnknown", { attached: true }), R("att80", { attached: true, quotaLeft: 80 }), R("freshUnknown"), R("fresh90b", { quotaLeft: 90 })];
  assert.deepEqual(rankDispatch(list).map((a) => a.agentId), ["att80", "att30", "fresh90", "fresh90b"]);
  assert.equal(pickTier(R("x", { attached: true, quotaLeft: 15 })), PICK_TIER.attached, "已用正好 85% 还能派");
});

// #1929: 小额度 (按量剩余不到 1M) 与只有百分比 (总量未知) 的不再自动派, 同人员池 "可用"; 充足的按剩余 token 多的在前
const M = (daily: number, used = 0): CtxQuotaMeter[] => [{ label: "今日额度", used, limit: daily, unit: "token" }, { label: "周期额度", used, limit: daily * 5, unit: "token" }];
test("额度总量: 小额度与总量未知的不进, 充足的剩余 token 多的在前", () => {
  const list = [
    R("small1", { quotaLeft: 100, quotaMeters: M(75_000) }),
    R("big8", { quotaLeft: 90, quotaMeters: M(8_000_000, 800_000) }),
    R("pctOnly", { quotaLeft: 100, quotaMeters: [{ label: "本周", used: 0, limit: 100, unit: "percent" }] }),
    R("big16", { quotaLeft: 100, quotaMeters: M(16_000_000) }),
    R("attSmall", { attached: true, quotaLeft: 100, quotaMeters: M(75_000) }),
    R("attBig", { attached: true, quotaLeft: 50, quotaMeters: M(8_000_000, 4_000_000) }),
  ];
  assert.deepEqual(rankDispatch(list).map((a) => a.agentId), ["attBig", "big16", "big8"]);
  assert.equal(quotaRoom(list[1]!), 7_200_000);
  assert.equal(quotaRoom(list[2]!), undefined, "只有百分比读不出总量");
  assert.equal(pickBlock(list[0]!), "额度总量太小");
  assert.equal(pickBlock(list[2]!), "额度总量读不出");
  assert.equal(pickTier(R("edge", { quotaLeft: 15, quotaMeters: M(8_000_000, 6_800_000) })), PICK_TIER.fresh, "8M 用到 85% 还剩 1.2M 算充足");
});

// #1929 主人原话的四类: 额度用完, 已用超过 85%, 额度查不到, 总量太小, 都不被自动选中, 各自写明原因
test("不可自动派的原因: 用完, 超过 85%, 读不出, 总量太小; 可派的没有原因", () => {
  assert.equal(quotaBlock({ quotaLeft: 0, quotaMeters: BIG }), "额度用完");
  assert.equal(quotaBlock({ quotaLeft: 50, quotaOut: true, quotaMeters: BIG }), "额度用完");
  assert.equal(quotaBlock({ quotaLeft: 9, quotaMeters: BIG }), "已用 91%, 超过 85%");
  assert.equal(quotaBlock({}), "额度读不出");
  assert.equal(quotaBlock({ quotaLeft: 100, quotaMeters: M(75_000) }), "额度总量太小");
  assert.equal(quotaBlock({ quotaLeft: 60, quotaMeters: BIG }), undefined);
  assert.equal(pickBlock(R("b", { quotaLeft: 60, busy: true })), "忙");
  assert.equal(pickBlock(R("l", { quotaLeft: 60, localOnly: true })), "仅本地使用");
  const r = dispatchPickCore([R("unknown", { quotaMeters: undefined }), R("low", { quotaLeft: 10, quotaMeters: M(8_000_000, 7_200_000) }), R("small", { quotaLeft: 100, quotaMeters: M(75_000) })]);
  assert.deepEqual(r.pick, []);
  assert.deepEqual([r.stats.idleWithQuota, r.stats.quotaLow, r.stats.quotaUnknown, r.stats.quotaSmall], [0, 1, 1, 1]);
});

test("忙的和额度用完 (剩 0) 的不进; 统计分开数", () => {
  const list = [R("busy", { attached: true, busy: true, quotaLeft: 99 }), R("out", { attached: true, quotaLeft: 0 }), R("ok", { quotaLeft: 40 }), R("low", { attached: true, quotaLeft: 14 }), R("unknown")];
  const r = dispatchPickCore(list);
  assert.deepEqual(r.pick.map((a) => a.agentId), ["ok"], "已用超过 85% 与额度未知的不自动选");
  assert.deepEqual(r.stats, { total: 5, attached: 3, idle: 4, idleWithQuota: 1, quotaOut: 1, quotaLow: 1, quotaUnknown: 1, quotaSmall: 0, busy: 1, working: 0, pending: 0, reusable: 0, busySettled: 0, busyElsewhere: 1 });
  assert.deepEqual(dispatchStats([]), { total: 0, attached: 0, idle: 0, idleWithQuota: 0, quotaOut: 0, quotaLow: 0, quotaUnknown: 0, quotaSmall: 0, busy: 0, working: 0, pending: 0, reusable: 0, busySettled: 0, busyElsewhere: 0 });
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

// #2254: 忙按来源拆开, 回合在跑 + 待报到 + 回合已落定 (网关快照报忙) + 没有本服务桥接 = 忙, 差值有名
test("忙拆成 在干活, 待报到, 回合已落定, 别处忙, 加起来等于忙", () => {
  const br = (state: "working" | "pending" | "idle" | "error") => ({ id: `t_${state}`, name: state, room: "1", state, lastActive: 1 });
  const list = [R("run", { busy: true, bridge: br("working"), quotaLeft: 60 }), R("join", { busy: true, bridge: br("pending"), quotaLeft: 60 }), R("gwIdle", { busy: true, bridge: br("idle"), quotaLeft: 60 }), R("gwErr", { busy: true, bridge: br("error"), quotaLeft: 60 }), R("solo", { busy: true, quotaLeft: 60 }), R("free", { bridge: br("idle"), quotaLeft: 60 })];
  const s = dispatchStats(list);
  assert.deepEqual([s.busy, s.working, s.pending, s.busySettled, s.busyElsewhere], [5, 1, 1, 2, 1]);
  assert.equal(s.working + s.pending + s.busySettled + s.busyElsewhere, s.busy);
});
