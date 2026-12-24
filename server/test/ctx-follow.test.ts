import assert from "node:assert/strict";
import { test } from "node:test";
import { BOARD_GROUP, BRIDGE_REASON, MENTION_REASON, TODO_PLUGIN, bridgeFailReason, declineOf, dispatchFailOf, pickTier, refusalOf, type CtxGatewayAgent } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { handleCtx } from "../src/ctx/route";
import { boardFollow } from "../src/ctx/board";
import { agentGate, withBridges } from "../src/ctx/pool";
import { noteFail } from "../src/ctx/dispatch-fail";
import { precheckQuota, quotaOutUntil } from "../src/ctx/quota-out";
import { ApiFail } from "../src/http";
import { PDataStore } from "../src/plugins/pdata";
import { TodoStore } from "../src/plugins/todos";
import { BASE, OWNER_UID, chatCore } from "./chat-core";

// #1266: 回合落定后看板跟着真实执行状态; 额度失败的人从可派里剔掉; 派前预检剩 0 回 402
const G1 = "1001";
const TARGET = { gateway: "gw", agentId: "a1", accountId: "acc" };

function setup() {
  const t = chatCore();
  const ctx = new CtxService(t.sql, null, () => t.core);
  const todos = new TodoStore(t.sql, new PDataStore(t.sql), () => OWNER_UID, (fn) => fn());
  Object.assign(t.core, {
    ctx,
    config: { settings: async () => ({}) },
    kernel: { isEnabled: (uid: string, id: string) => uid === OWNER_UID && id === TODO_PLUGIN },
    l2a: { aspects: () => [], get: () => ({ todos }), publish: () => undefined, on: () => false },
  });
  const lead = ctx.store.issue(OWNER_UID, { kind: "local", name: "NeKo-PM", scope: { kind: "room", channel: G1 }, perms: ["read", "send"], ttlMs: 86_400_000 });
  const bridge = async (name: string) => {
    const r = await ctx.store.issue(OWNER_UID, { kind: "cloud-user", name, product: "hark", scope: { kind: "room", channel: G1 }, perms: ["read"], mention: { mode: "all" }, ttlMs: 86_400_000 });
    ctx.store.update({ ...ctx.store.grant(r.grant.id)!, target: TARGET });
    ctx.store.join(ctx.store.grant(r.grant.id)!);
    return ctx.store.grant(r.grant.id)!;
  };
  const write = async (items: unknown[]) => {
    const url = new URL(`${BASE}/api/v1/ctx/board`);
    const res = await handleCtx(t.core, new Request(url, { method: "POST", headers: { Authorization: `Bearer ${(await lead).token}` }, body: JSON.stringify({ items }) }), url);
    assert.equal(res.status, 200, await res.clone().text());
  };
  return { ...t, ctx, todos, bridge, write };
}

test("看板跟着回合: 负责人回合失败, 它名下进行中的改挂起并写原因; 完成也改挂起; 别人的与非进行中的不动", async () => {
  const t = setup();
  const g = await t.bridge("调度开发-衡池");
  await t.write([
    { id: "i1", title: "假在做的活", state: "doing", who: "调度开发-衡池", note: "原说明" },
    { id: "i2", title: "两人一起做", state: "doing", who: "白泽, 调度开发-衡池" },
    { id: "i3", title: "别人的", state: "doing", who: "调度开发-衡池二号" },
    { id: "i4", title: "还没开始", state: "open", who: "调度开发-衡池" },
  ]);
  const changed = await boardFollow(t.core, g, "error", "@ 后 5 分钟没开工 (网关收下了, 上游一直没开始), 换一位或请接入它的人看下网关");
  assert.deepEqual(changed.sort(), ["两人一起做", "假在做的活"]);
  const rows = new Map(t.todos.list(BOARD_GROUP).map((r) => [r.title, r]));
  assert.equal(rows.get("假在做的活")!.state, "hold");
  assert.match(rows.get("假在做的活")!.note ?? "", /^\[\d\d-\d\d \d\d:\d\d\] 执行失败: @ 后 5 分钟没开工.*\n原说明$/);
  assert.equal(rows.get("别人的")!.state, "doing", "名字只差后缀的不算");
  assert.equal(rows.get("还没开始")!.state, "open");
  assert.deepEqual(await boardFollow(t.core, g, "error", "再一次"), [], "已挂起的不重复改");
  await t.write([{ id: "i5", title: "做完一回合", state: "doing", who: "调度开发-衡池" }]);
  assert.deepEqual(await boardFollow(t.core, g, "done", ""), ["做完一回合"]);
  assert.match(t.todos.list(BOARD_GROUP).find((r) => r.title === "做完一回合")!.note ?? "", /回合已结束, 负责人已停/);
});

test("额度失败剔出可派: 上一回合 usage limit 失败的标额度用完, 不进 pick; 其它异常照旧是卡住", async () => {
  const t = setup();
  const g = await t.bridge("写手");
  const now = Date.now();
  t.ctx.store.bridge({ gid: g.id, seq: 9, room: G1, gateway: "gw", mid: "m9", state: "failed", reason: bridgeFailReason("sendFail", "You've reached your plan's usage limit."), at: now - 1000, done: now - 500 });
  const row: CtxGatewayAgent = { gateway: "gw", gatewayName: "VPS", agentId: "a1", name: "写手", accountId: "acc", busy: false, attached: true };
  withBridges(t.core, OWNER_UID, [row]);
  assert.equal(row.bridge?.state, "error");
  assert.equal(row.quotaOut, true);
  assert.equal(pickTier(row), undefined);
});

test("派前预检: 单查剩 0 记额度用完并回 402; 查不到不拦; 记过的直接 402", async () => {
  const t = setup();
  const g = await t.bridge("调度");
  const out = { call: async () => ({ accountId: "acc", quota: { daily: { used: 100, limit: 100 } } }) };
  await assert.rejects(precheckQuota(t.core, g, out as never, "gw", { id: "x1", name: "写手-甲", accountId: "acc" }), (e: unknown) => e instanceof ApiFail && e.status === 402 && /写手-甲 额度用完/.test(e.message));
  assert.ok(quotaOutUntil(OWNER_UID, "gw", "x1"), "记下了");
  await assert.rejects(precheckQuota(t.core, g, { call: async () => ({}) } as never, "gw", { id: "x1", name: "写手-甲", accountId: "acc" }), (e: unknown) => e instanceof ApiFail && e.status === 402);
  const down = { call: async () => Promise.reject(new Error("网关 /quota 超时")) };
  await precheckQuota(t.core, g, down as never, "gw", { id: "x2", name: "写手-乙", accountId: "acc" });
  const left = { call: async () => ({ accountId: "acc", quota: { daily: { used: 20, limit: 100 } } }) };
  await precheckQuota(t.core, g, left as never, "gw", { id: "x3", name: "写手-丙", accountId: "acc" });
});

test("选人闸门: 它在任何群有回合在跑或网关报忙就跳过; 上一回合叫不醒或拒绝接活的不再选; 空闲正常的放行", async () => {
  const t = setup();
  const g = await t.bridge("写手");
  const now = Date.now();
  const gate = (a: { status?: string; activity?: string } = {}) => () => agentGate(t.core, OWNER_UID, "gw", "a1", { name: "写手", ...a });
  gate()();
  assert.throws(gate({ status: "busy" }), (e: unknown) => e instanceof ApiFail && e.status === 409 && /正在/.test(e.message), "网关报忙");
  t.ctx.store.bridge({ gid: g.id, seq: 1, room: "2002", gateway: "gw", mid: "m1", state: "forwarded", reason: "", at: now - 1000, done: 0 });
  assert.throws(gate(), (e: unknown) => e instanceof ApiFail && e.status === 409 && /正在/.test(e.message), "别的群在跑也算忙, 一人同时只做一件");
  t.ctx.store.bridge({ gid: g.id, seq: 1, room: "2002", gateway: "gw", mid: "m1", state: "failed", reason: BRIDGE_REASON.unstarted, at: now - 1000, done: now - 10 });
  assert.throws(gate(), (e: unknown) => e instanceof ApiFail && e.status === 409 && /没开工.*剔掉/.test(e.message), "叫不醒的不再选");
  const why = refusalOf("抱歉, 接不了外部派下来的活")!;
  t.ctx.store.bridge({ gid: g.id, seq: 1, room: "2002", gateway: "gw", mid: "m1", state: "failed", reason: why, at: now - 1000, done: now - 10 });
  assert.throws(gate(), (e: unknown) => e instanceof ApiFail && e.status === 409 && /拒绝接活/.test(e.message), "拒绝接活的不再选");
  const row: CtxGatewayAgent = { gateway: "gw", gatewayName: "VPS", agentId: "a1", name: "写手", accountId: "acc", busy: false, attached: true };
  withBridges(t.core, OWNER_UID, [row]);
  assert.equal(pickTier(row), undefined, "人员池里也不可派");
});

test("拒绝接活的判法: 只认明确拒绝的短回复", () => {
  assert.match(refusalOf("接不了外部派下来的活")!, /拒绝接活/);
  assert.match(refusalOf("I cannot accept this task")!, /拒绝接活/);
  assert.equal(refusalOf("我无法接入数据库, 换了个方式做完了"), undefined);
  assert.equal(refusalOf(`接不了的活${"很长".repeat(300)}`), undefined, "长篇正文不判");
});

test("拒接过的人 (#1294): 令牌换了也不再选, 人员池行带拒接标记且不可派; 没额度与超时不算拒接", async () => {
  const t = setup();
  const g = await t.bridge("写手");
  const gate = () => agentGate(t.core, OWNER_UID, "gw", "a1", { name: "写手" });
  await noteFail(t.core, g, { room: G1, seq: 5, reason: "x", decline: "no_quota", said: "usage limit" });
  gate();
  await noteFail(t.core, g, { room: G1, seq: 6, reason: "它回复拒绝接活", decline: "policy_refused", said: "我不接外部的活" });
  assert.throws(gate, (e: unknown) => e instanceof ApiFail && e.status === 409 && /策略拒接.*不再派/.test(e.message));
  const row: CtxGatewayAgent = { gateway: "gw", gatewayName: "VPS", agentId: "a1", name: "写手", accountId: "acc", busy: false, attached: true };
  withBridges(t.core, OWNER_UID, [row]);
  assert.equal(row.refused?.kind, "policy_refused");
  assert.equal(pickTier(row), undefined);
});

test("四类分法: 拒接看回复, 没额度看原话, 超时看三句; 别的不计", () => {
  assert.equal(declineOf("抱歉, 接不了外部派下来的活")?.kind, "policy_refused");
  assert.equal(declineOf("我不走工作区授权, 请直接在对话里说")?.kind, "no_workspace");
  assert.equal(declineOf("Workspace is not enabled for me, cannot take it")?.kind, "no_workspace");
  assert.equal(declineOf("已经在工作区里改好了, PR 在这"), undefined);
  assert.equal(dispatchFailOf({ reason: "它回复出错 (402 usage limit reached), 可以稍后再 @ 一次" }), "no_quota");
  assert.equal(dispatchFailOf({ reason: MENTION_REASON.timeout }), "timeout");
  assert.equal(dispatchFailOf({ reason: BRIDGE_REASON.unstarted }), "timeout");
  assert.equal(dispatchFailOf({ reason: bridgeFailReason("sendFail", "fetch failed") }), undefined);
});
