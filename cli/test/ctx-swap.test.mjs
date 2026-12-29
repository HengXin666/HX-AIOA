// hxaioa ctx swap (#998 换人闭环): 超时 / 异常两类判定, 选人, --apply 收回原令牌
import assert from "node:assert/strict";
import { test } from "node:test";
import { merge } from "../src/ctx-bridges.mjs";
import { swapCandidates, swapCause, swapPlan, swapReinitFirst } from "../src/ctx-swap.mjs";
import { fakeServer, home, run } from "./helpers.mjs";
// #1929: 可派要按量剩余不少于 1M
const BIG = [{ label: "今日额度", used: 0, limit: 8_000_000, unit: "token" }];

const CTX = "/api/v1/ctx";
const NOW = 1_800_000_000_000;
const ME = { id: "ctx_ab12", name: "调度", scope: { kind: "room", channel: "1" }, perms: ["read", "dispatch"], triggers: [], expires: NOW, head: 1 };
const br = (id, agentId, state, extra = {}) => ({ id, name: `开发-${id}`, gateway: "gw1", agentId, room: "1", topic: 7, state, lastActive: NOW, expires: 9e15, ...extra });
const BRIDGES = { now: NOW, bridges: [br("ctx_t", "bot1", "timeout", { task: { seq: 4520, at: NOW } }), br("ctx_q", "bot2", "error", { reason: "转给它失败 (额度用完)" }), br("ctx_d", "bot3", "error", { reason: "转给它失败 (网关 502)" }), br("ctx_w", "bot4", "working"), br("ctx_p", "bot5", "pending")] };
const AGENTS = { agents: [
  { gateway: "gw1", agentId: "bot1", name: "甲", busy: false, quotaLeft: 50, quotaMeters: BIG, platform: "hark" },
  { gateway: "gw1", agentId: "bot6", name: "己", busy: false, quotaLeft: 30, quotaMeters: BIG, platform: "hark" },
  { gateway: "gw1", agentId: "bot7", name: "庚", busy: false, quotaLeft: 90, quotaMeters: BIG, platform: "other" },
  { gateway: "gw1", agentId: "bot8", name: "辛", busy: true, quotaLeft: 99, quotaMeters: BIG, platform: "hark" },
  { gateway: "gw1", agentId: "bot9", name: "壬", busy: false, quotaLeft: 0, quotaMeters: BIG, platform: "hark" },
] };

test("判定: 超时未回复换 (未确认); 异常像额度的是无额度, 其余是 502; 进行中 / 待确认 / 空闲不换", () => {
  assert.equal(swapCause({ state: "timeout" }), "unconfirmed");
  assert.equal(swapCause({ state: "error", reason: "转给它失败 (额度用完)" }), "quota");
  assert.equal(swapCause({ state: "error", reason: "转给它失败", quotaLeft: 0 }), "quota");
  // quotaFull 是满额未用 (协议: 每项都没用), 合并后不判异常, 不换
  assert.equal(swapCause(merge({ state: "idle" }, { busy: false, quotaLeft: 100, quotaFull: true })), undefined);
  assert.equal(swapCause(merge({ state: "idle" }, { busy: false, quotaLeft: 0 })), "quota");
  assert.equal(swapCause({ state: "error", reason: "转给它失败 (网关 502)" }), "502");
  for (const s of ["working", "pending", "idle"]) assert.equal(swapCause({ state: s }), undefined, s);
});

test("计划: 只换超时与异常, 同平台空闲有额度的先, 不重复给同一人, 不选忙的 / 满的 / 别的桥接里的; 没人可换只收回", async () => {
  const plan = await swapPlan(BRIDGES.bridges, AGENTS.agents);
  assert.deepEqual(plan.map((s) => [s.id, s.cause, s.to]), [["ctx_t", "unconfirmed", "gw1/bot6"], ["ctx_q", "quota", "gw1/bot7"], ["ctx_d", "502", undefined]]);
  assert.equal(plan[0].command, "hxaioa ctx dispatch gw1/bot6 --room 1 --topic 7 --name 开发-ctx_t");
  assert.equal(plan[0].release, "hxaioa ctx release ctx_t revoke");
  assert.equal(plan[0].task, 4520);
});

test("候选: 满额未用的可接手且排最前, 额度用完的不选", () => {
  const agents = [
    { gateway: "gw1", agentId: "full", name: "满", busy: false, quotaLeft: 100, quotaMeters: BIG, quotaFull: true },
    { gateway: "gw1", agentId: "half", name: "半", busy: false, quotaLeft: 50, quotaMeters: BIG },
    { gateway: "gw1", agentId: "zero", name: "空", busy: false, quotaLeft: 0, quotaMeters: BIG },
  ];
  const c = swapCandidates(agents, { gateway: "gw1", agentId: "orig" }, new Set());
  assert.deepEqual(c.map((x) => [x.id, x.left]), [["gw1/full", 2100], ["gw1/half", 2050]], "额度充足加分 (#1589)");
});

async function logged() {
  const srv = await fakeServer((r) => (r.path === `${CTX}/me` ? { json: ME } : r.path === `${CTX}/bridges` ? { json: BRIDGES } : r.path === `${CTX}/agents` ? { json: AGENTS } : r.path.endsWith("/release") ? { json: { action: "revoke" } } : undefined));
  const dir = home();
  assert.equal((await run(dir, srv.base, ["ctx", "login", srv.base, "hxc_t"])).code, 0);
  return { srv, dir };
}

test("ctx swap 默认只列不动; --apply 收回超时与异常的原令牌; --json 给账本", async () => {
  const { srv, dir } = await logged();
  try {
    const dry = await run(dir, srv.base, ["ctx", "swap"]);
    assert.equal(dry.code, 0, dry.stderr);
    assert.match(dry.stdout, /^开发-ctx_t \(ctx:ctx_t\) 未确认, 派活 #4520\n  收回: hxaioa ctx release ctx_t revoke\n  改派给 gw1\/bot6: hxaioa ctx dispatch gw1\/bot6 --room 1 --topic 7 --name 开发-ctx_t, 它报到后在议题 #7 里 @ 它 并引用 #4520$/m);
    assert.match(dry.stdout, /开发-ctx_d .*502 \(转给它失败 \(网关 502\)\)\n  收回: .*\n  没有空闲且有额度的可换/);
    assert.equal(srv.reqs.filter((r) => r.path.endsWith("/release")).length, 0, "不加 --apply 不动");
    const j = JSON.parse((await run(dir, srv.base, ["ctx", "swap", "--apply", "--json"])).stdout);
    assert.equal(j.applied, true);
    assert.deepEqual(srv.reqs.filter((r) => r.path.endsWith("/release")).map((r) => [r.path, r.body.action]), [["/api/v1/ctx/grants/ctx_t/release", "revoke"], ["/api/v1/ctx/grants/ctx_q/release", "revoke"], ["/api/v1/ctx/grants/ctx_d/release", "revoke"]]);
  } finally {
    await srv.close();
  }
});

test("拒接与工作区不通先规范初始化重接 (#2352, 同服务端 swapReinitFirst): 计划给 ctx reconnect 不换人, --apply 也不收回", async () => {
  const decline = br("ctx_r", "bot3", "error", { reason: '它回复拒绝接活 ("不支持从外部看板接活"), 宿主不接外部派活, 请接入它的人检查后再用' });
  const ws = br("ctx_w", "bot4", "error", { reason: "工作区不通: hx-aioa: 本机没装 hxoa; 一键修复: 取消并重新接入 (hxaioa ctx reconnect ctx_w)", wsBlock: "工作区不通: hx-aioa: 本机没装 hxoa" });
  const other = br("ctx_d", "bot5", "error", { reason: "转给它失败 (网关 502)" });
  assert.equal(swapReinitFirst(decline), true);
  assert.equal(swapReinitFirst(ws), true);
  assert.equal(swapReinitFirst(other), false);
  assert.equal(swapReinitFirst({ state: "idle", wsBlock: "工作区不通: 接入时没带工作区" }), false, "没带工作区的空闲接入不是异常, 不走这条");
  const plan = await swapPlan([decline, ws, other], AGENTS.agents);
  assert.deepEqual(plan.map((s) => [s.id, s.reconnect ?? null, s.to ?? null]), [["ctx_r", "hxaioa ctx reconnect ctx_r", null], ["ctx_w", "hxaioa ctx reconnect ctx_w", null], ["ctx_d", null, "gw1/bot7"]]);
  assert.equal(plan[0].release, undefined, "重接的不收回");
});
