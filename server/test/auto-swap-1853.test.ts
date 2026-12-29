import assert from "node:assert/strict";
import { test } from "node:test";
import { AUTO_SWAP_MAX, BRIDGE_REASON, CTX_BRIDGE_JOIN_MS, SWAP_DECLINE_WHY, SWAP_WS_WHY, agentBridgeOf, bridgeGrantOf, dispatchFailCore, swapCandidates, type CtxDispatchBridgeReq, type CtxGatewayAgent, type CtxGrant, type CtxGrantSwap } from "@hx-aioa/protocol";
import { AUTO_SWAP_RETRY_MS, AUTO_SWAP_WINDOW_MS, handName, handOver, noteBase, swapDeclined, swapDue, swapLate, swapUnstarted } from "../src/ctx/auto-swap";
import { keepBase } from "../src/ctx/dispatch";
import { CtxStore } from "../src/ctx/store";
import { memSql } from "./sql";

// #1853 没开工自动换人: 没开工 / 没动静落定后, 与送达后过了报到时限没报到的, 服务端按 ctx swap 同一套候选经切点 agent.dispatch.fail 换人,
// 收回原令牌, 给接手的在同一群 / 议题开桥接, 它报到时把原派活那条转给它; 换没换成都写进转发记录原因与群里一行
const ISSUER = "u_in";
const ROOM = "100008";
const NOW = Date.now();
type G = CtxGrant & CtxGrantSwap;
// #1929: 可派要按量剩余够 1M
const AMPLE = [{ label: "今日额度", used: 0, limit: 8_000_000, unit: "token" as const }];
const row = (a: Partial<CtxGatewayAgent> & { agentId: string; name: string }): CtxGatewayAgent => ({ gateway: "gw", gatewayName: "VPS", busy: false, quotaLeft: 90, quotaMeters: AMPLE, platform: "hark", ...a });

function setup(opt: { agents?: CtxGatewayAgent[]; skip?: boolean; failFor?: string } = {}) {
  const store = new CtxStore(memSql());
  const lines: string[] = [];
  const forwarded: { grant: CtxGrant; seq: number; text: string }[] = [];
  const asked: CtxDispatchBridgeReq[] = [];
  const decided: unknown[] = [];
  const handed: { from: string; to?: string; cause?: string }[] = [];
  const agents = opt.agents ?? [row({ agentId: "old", name: "服务端开发-小降" }), row({ agentId: "b1", name: "服务端开发-小统", quotaLeft: 40 }), row({ agentId: "b2", name: "服务端开发-小寻", quotaLeft: 80 }), row({ agentId: "b3", name: "前端开发-衡昭", busy: true, quotaLeft: 99 })];
  const issue = async (name: string, agentId: string, extra: Partial<G> = {}) => {
    const r = await store.issue(ISSUER, { kind: "cloud-user", name, scope: { kind: "room", channel: ROOM }, perms: ["read", "send"], ttlMs: 86_400_000 });
    const g = { ...store.grant(r.grant.id)!, target: { gateway: "gw", agentId }, workspace: true, ...extra } as G;
    store.update(g);
    return store.grant(g.id)! as G;
  };
  const aspects = (p: string) => {
    if (p === "ctx.dispatch.agents") return [{ plugin: "t", run: async () => ({ agents }) }];
    if (p === "agent.dispatch.fail") return [{ plugin: "t", run: async (x: unknown, next: () => Promise<unknown>) => (decided.push(x), opt.skip ? { skip: true } : next()) }];
    if (p === "ctx.dispatch.bridge")
      return [{ plugin: "t", run: async (x: { req: CtxDispatchBridgeReq }) => (asked.push(x.req), x.req.agentId === opt.failFor ? Promise.reject(new Error("账号已标记仅本地使用, 禁止桥接")) : { grant: await issue(x.req.name, x.req.agentId, { delivered: NOW }), delivered: true }) }];
    if (p === "ctx.dispatch.unplace") return [{ plugin: "t", run: async () => null }];
    if (p === "agent.grant.revoke") return [{ plugin: "t", run: async (x: { grant: CtxGrant; cause: string }, next: () => Promise<unknown>) => (handed.push({ from: x.grant.id, cause: x.cause }), next()) }];
    if (p === "agent.grant.handover") return [{ plugin: "t", run: async (x: { from: CtxGrant; to?: CtxGrant }, next: () => Promise<unknown>) => (handed.push({ from: x.from.id, ...(x.to ? { to: x.to.id } : {}) }), next()) }];
    if (p === "agent.mention.forward") return [{ plugin: "t", run: async (x: { grant: CtxGrant; seq: number; text: string }) => (forwarded.push(x), { handled: true }) }];
    return [];
  };
  const core = {
    l2a: { on: () => true, get: () => ({}), aspects },
    ctx: { store, revoked: () => undefined },
    pipeline: { fromInput: async (i: { data?: { text?: string }; text?: string }) => void lines.push(JSON.stringify(i)) },
    store: { bySeq: async (seq: number) => ({ seq, kind: "event", by: "u_owner", source: { id: "user:u_owner", type: "user" }, data: { title: "", summary: "@服务端开发-小降 修一下 #1853" } }) },
  } as never;
  return { core, store, lines, forwarded, asked, decided, issue, handed };
}

test("该不该换: 送达后没报到超时与没开工 / 没动静的异常换; 进行中, 空闲, 别的异常, 过了时间窗或刚试过没换成的不换", async () => {
  const t = setup();
  const late = await t.issue("前端开发-小界", "x", { delivered: NOW - CTX_BRIDGE_JOIN_MS - 1 });
  const lb = agentBridgeOf(bridgeGrantOf(late, null), NOW);
  assert.deepEqual(swapDue(late, lb, null, NOW), { g: late, why: "接入说明送达后没报到" });
  assert.equal(swapDue({ ...late, delivered: NOW - AUTO_SWAP_WINDOW_MS - 1 }, lb, null, NOW), null, "太久以前送达的不换");
  assert.equal(swapDue({ ...late, autoSwap: { at: NOW - 60_000, why: "x" } }, lb, null, NOW), null, "刚试过没换成, 过重试间隔再来");
  assert.ok(swapDue({ ...late, autoSwap: { at: NOW - AUTO_SWAP_RETRY_MS, why: "x" } }, lb, null, NOW));
  const g = await t.issue("服务端开发-小降", "old", { joined: NOW - 3600_000 });
  const fail = (reason: string) => ({ gid: g.id, seq: 25783, room: ROOM, gateway: "gw", mid: "m", state: "failed" as const, reason, at: NOW - 600_000, done: NOW - 300_000 });
  for (const why of [BRIDGE_REASON.unstarted, BRIDGE_REASON.stalled]) {
    const last = fail(why);
    assert.deepEqual(swapDue(g, agentBridgeOf(bridgeGrantOf(g, last), NOW), last, NOW), { g, why, seq: 25783 });
  }
  // #2234: 回复拒接 / 工作区未装不当终态, 进二次调度 (decline: 先规范初始化重接)
  for (const why of [`它回复拒绝接活 ("不支持从外部看板接活"), 宿主不接外部派活, 请接入它的人检查后再用`, `它回复工作区没开 ("工作区没开, 接不了"), 接入时要开工作区授权, 请接入它的人检查后再用`]) {
    const last = fail(why);
    assert.deepEqual(swapDue(g, agentBridgeOf(bridgeGrantOf(g, last), NOW), last, NOW), { g, why: SWAP_DECLINE_WHY, seq: 25783, decline: true });
  }
  const other = fail("网关没送到 (502), 请接入它的人看下网关后再 @");
  assert.equal(swapDue(g, agentBridgeOf(bridgeGrantOf(g, other), NOW), other, NOW), null, "投递失败不在自动换的范围");
  const idle = { ...fail(""), state: "replied" as const };
  assert.equal(swapDue(g, agentBridgeOf(bridgeGrantOf(g, idle), NOW), idle, NOW), null);
});

test("候选与切点 core 同 ctx swap: 不是它, 不忙, 不在别的桥接里, 额度够; 分高的接手, 没人可换放弃", () => {
  const agents = [row({ agentId: "old", name: "甲" }), row({ agentId: "b1", name: "乙", quotaLeft: 40 }), row({ agentId: "b2", name: "丙", quotaLeft: 80 }), row({ agentId: "b3", name: "丁", busy: true }), row({ agentId: "b4", name: "戊", quotaLeft: 10 })];
  const c = swapCandidates(agents, { gateway: "gw", agentId: "old" }, new Set(["gw/b2"]));
  assert.deepEqual(c.map((x) => x.id), ["gw/b1"]);
  assert.deepEqual(dispatchFailCore({ cause: "unconfirmed", attempt: 2, candidates: c }), { to: "gw/b1" });
  assert.deepEqual(dispatchFailCore({ cause: "unconfirmed", attempt: 2, candidates: [] }), { skip: true });
  assert.deepEqual(dispatchFailCore({ cause: "502", attempt: 1, candidates: c }), { retry: true });
});

test("没开工落定后马上换: 经切点选分最高的, 同群同名开桥接, 收回原令牌, 转发记录与群里写已自动换给谁; 接手的报到时原活转给它", async () => {
  const t = setup();
  noteBase(new URL("https://aioa.example.com/api/v1/ctx/me"));
  const g = await t.issue("服务端开发-小降", "old", { joined: NOW - 3600_000 });
  t.store.bridge({ gid: g.id, seq: 25783, room: ROOM, gateway: "gw", mid: "m1", state: "failed", reason: BRIDGE_REASON.unstarted, at: NOW - 600_000, done: NOW - 10 });
  const to = await swapUnstarted(t.core, { gid: g.id, seq: 25783 }, BRIDGE_REASON.unstarted);
  assert.equal(to, "服务端开发-小寻", "同平台额度剩得多的");
  assert.equal(t.decided.length, 1, "选人过切点 agent.dispatch.fail");
  assert.deepEqual(t.asked, [{ gateway: "gw", agentId: "b2", room: ROOM, name: "服务端开发-小寻", workspace: true, auto: true }]);
  assert.equal(t.store.grant(g.id), null, "原令牌已收回");
  assert.match(t.store.bridgeOf(g.id, 25783)!.reason, /没开工.*; 已自动换给 服务端开发-小寻/);
  assert.equal(t.lines.length, 1);
  assert.match(t.lines[0]!, /服务端开发-小降 @ 后 5 分钟没开工.*已自动换给 服务端开发-小寻/);
  const next = t.store.grants(ISSUER).find((x) => x.name === "服务端开发-小寻")! as G;
  assert.deepEqual(next.handover, { seq: 25783, from: "服务端开发-小降", n: 1 });
  assert.deepEqual(t.handed, [{ from: g.id, cause: "handover" }, { from: g.id, to: next.id }], "#1899 原令牌按 handover 吊销, 补授过的工作区经切点搬给接手的");
  await handOver(t.core, next);
  assert.equal(t.forwarded.length, 1);
  assert.equal(t.forwarded[0]!.seq, 25783);
  assert.equal(t.forwarded[0]!.grant.id, next.id);
  assert.match(t.forwarded[0]!.text, /^@服务端开发-小降 修一下 #1853\n\(这句话原本 @ 的是 服务端开发-小降, 服务端开发-小降 没开工, 自动转给了你\)$/);
  assert.equal(await swapUnstarted(t.core, { gid: g.id, seq: 25783 }, BRIDGE_REASON.unstarted), undefined, "再来一次找不到原令牌, 不重复换");
});

test("没人可换或切点放弃: 不收回, 原因写明没有自动换人与为什么, 群里只说一次; 接手的也没开工最多换 2 次", async () => {
  const t = setup({ agents: [row({ agentId: "old", name: "服务端开发-小降" }), row({ agentId: "b3", name: "前端开发-衡昭", busy: true })] });
  noteBase(new URL("https://aioa.example.com/api/v1/ctx/me"));
  const g = await t.issue("服务端开发-小降", "old", { joined: NOW - 3600_000 });
  t.store.bridge({ gid: g.id, seq: 25783, room: ROOM, gateway: "gw", mid: "m1", state: "failed", reason: BRIDGE_REASON.unstarted, at: NOW - 600_000, done: NOW - 10 });
  assert.equal(await swapUnstarted(t.core, { gid: g.id, seq: 25783 }, BRIDGE_REASON.unstarted), undefined);
  assert.ok(t.store.grant(g.id), "没换成不收回");
  assert.match(t.store.bridgeOf(g.id, 25783)!.reason, /; 没有自动换人: 没有不忙, 额度够, 不在别的桥接里的$/);
  assert.equal((t.store.grant(g.id) as G).autoSwap?.why, "没有自动换人: 没有不忙, 额度够, 不在别的桥接里的");
  assert.equal(await swapLate(t.core, ISSUER, NOW + AUTO_SWAP_RETRY_MS + 1), 0);
  assert.equal(t.lines.length, 1, "结果没变不再在群里说");
  const s = setup({ skip: true });
  noteBase(new URL("https://aioa.example.com/api/v1/ctx/me"));
  const h = await s.issue("服务端开发-小统", "b1", { joined: NOW - 600_000, handover: { seq: 25783, from: "服务端开发-小降", n: AUTO_SWAP_MAX } });
  await swapUnstarted(s.core, { gid: h.id, seq: 25790 }, BRIDGE_REASON.unstarted);
  assert.equal(s.decided.length, 0, "换满次数不再选人");
  assert.match(s.lines[0]!, /已自动换过 2 次/);
  const k = await s.issue("服务端开发-小渎", "old", { joined: NOW - 600_000 });
  await swapUnstarted(s.core, { gid: k.id, seq: 25844 }, BRIDGE_REASON.unstarted);
  assert.equal(s.decided.length, 1);
  assert.ok(s.store.grant(k.id), "插件放弃就不换");
  assert.match(s.lines[1]!, /没有自动换人: 切点放弃换人/);
});

test("对账自动换: 送达后过了报到时限没报到的换掉, 接手的带上它最近那件活", async () => {
  const t = setup();
  noteBase(new URL("https://aioa.example.com/api/v1/ctx/me"));
  const late = await t.issue("前端开发-小界", "old", { delivered: NOW - 4 * 3600_000 });
  t.store.bridge({ gid: late.id, seq: 24921, room: ROOM, gateway: "gw", mid: "m2", state: "replied", reason: "", at: NOW - 4 * 3600_000, done: NOW - 4 * 3600_000 });
  assert.equal(await swapLate(t.core, ISSUER, NOW), 1);
  assert.equal(t.store.grant(late.id), null);
  const next = t.store.grants(ISSUER).find((x) => x.name === "服务端开发-小寻") as G;
  assert.deepEqual(next.handover, { seq: 24921, from: "前端开发-小界", n: 1 });
  assert.match(t.lines[0]!, /前端开发-小界 接入说明送达后没报到; 已自动换给 服务端开发-小寻/);
});

test("候选按派活同一套规则 (#1853 线上曾选中仅本地使用的账号): 仅本地使用, 拒接过, 额度用完的都不进", () => {
  const agents = [row({ agentId: "old", name: "甲" }), row({ agentId: "l1", name: "im全局", localOnly: true, quotaLeft: 100 }), row({ agentId: "r1", name: "乙", refused: { kind: "policy_refused", at: NOW, said: "不接" } }), row({ agentId: "q1", name: "丙", quotaOut: true }), row({ agentId: "ok", name: "丁", quotaLeft: 60 })];
  assert.deepEqual(swapCandidates(agents, { gateway: "gw", agentId: "old" }, new Set()).map((x) => x.id), ["gw/ok"]);
});

test("开桥接被拒就换下一个候选, 都不成写明试了谁; 原因只留最新一次结果", async () => {
  const t = setup({ failFor: "b2" });
  noteBase(new URL("https://aioa.example.com/api/v1/ctx/me"));
  const g = await t.issue("服务端开发-小降", "old", { joined: NOW - 3600_000 });
  t.store.bridge({ gid: g.id, seq: 25790, room: ROOM, gateway: "gw", mid: "m9", state: "failed", reason: BRIDGE_REASON.unstarted, at: NOW - 600_000, done: NOW - 10 });
  const to = await swapUnstarted(t.core, { gid: g.id, seq: 25790 }, BRIDGE_REASON.unstarted);
  assert.notEqual(to, undefined, "第一个候选被拒后换下一个接成");
  assert.equal(t.asked[0]!.agentId, "b2");
  assert.notEqual(t.asked[1]!.agentId, "b2");
  assert.equal(t.store.grant(g.id), null);
});

test("接手名: 自己名字合规就用, 否则用原名角色加接手与账号尾, 不沿用原名 (原令牌还在, 会撞同名)", () => {
  assert.equal(handName({ name: "服务端开发-小寻", agentId: "bot_x" }, "安卓开发-小冷"), "服务端开发-小寻");
  assert.equal(handName({ name: "Hark usdvh1qse6bj56hbre", agentId: "bot_acc_hark_usdvh1qse6bj56hbre_loliko_top" }, "安卓开发-小冷"), "安卓开发-接手" + handName({ name: "x", agentId: "bot_acc_hark_usdvh1qse6bj56hbre_loliko_top" }, "z-y").split("接手")[1]);
  assert.notEqual(handName({ name: "Hark a", agentId: "bot_acc_hark_aaa_loliko_top" }, "安卓开发-小冷"), handName({ name: "Hark b", agentId: "bot_acc_hark_bbb_loliko_top" }, "安卓开发-小冷"), "尾部同域名也不撞");
  assert.match(handName({ name: "Hark a", agentId: "bot_acc_hark_aaa_loliko_top" }, "安卓开发-小冷"), /^安卓开发-接手[0-9a-z]{1,4}$/);
});

test("服务地址记进库 (#1853 线上 DO 回收后对账拿不到内存里的地址, 一条没换): 开桥接时记一次, 地址没变不再读写", () => {
  const t = setup();
  keepBase(t.core, new URL("https://swap.example.org/api/v1/ctx/dispatch/bridge"));
  keepBase(t.core, new URL("https://swap.example.org/api/v1/ctx/dispatch/bridge"));
  const rows = t.store.sql.exec<{ v: string }>("SELECT v FROM ctx_mark WHERE k = 'auto_swap_base'").toArray();
  assert.deepEqual(rows.map((r) => r.v), ["https://swap.example.org"]);
});

// #2352: 拒接 / 工作区未装的二次调度两步 (#2234 只测了判定): 先同一 Agent 规范初始化重接, 重接过再拒才换人
const DECLINE = `它回复拒绝接活 ("不支持从外部看板接活"), 宿主不接外部派活, 请接入它的人检查后再用`;

test("拒接落定先规范初始化重接同一 Agent, 群里写正在重接, 报到后原活带重接标注转给它; 重接过再拒才换人", async () => {
  const t = setup();
  noteBase(new URL("https://aioa.example.com/api/v1/ctx/me"));
  const g = await t.issue("服务端开发-小降", "old", { joined: NOW - 3600_000 });
  t.store.bridge({ gid: g.id, seq: 25783, room: ROOM, gateway: "gw", mid: "m1", state: "failed", reason: DECLINE, at: NOW - 600_000, done: NOW - 10 });
  assert.equal(await swapDeclined(t.core, { gid: g.id, seq: 25783 }), "服务端开发-小降", "第一次不换人, 还是它");
  assert.equal(t.decided.length, 0, "重接不过换人切点");
  assert.deepEqual(t.asked, [{ gateway: "gw", agentId: "old", room: ROOM, name: "服务端开发-小降", workspace: true, reconnect: true }]);
  assert.equal(t.store.grant(g.id), null, "旧令牌收回");
  const again = t.store.grants(ISSUER).find((x) => x.name === "服务端开发-小降")! as G;
  assert.deepEqual(again.handover, { seq: 25783, from: "服务端开发-小降", n: 1, reinit: true });
  assert.equal(t.lines.length, 1);
  assert.match(t.lines[0]!, /服务端开发-小降 回复拒接或工作区未装; 正在重接: 已给 服务端开发-小降 规范初始化新对话 \(带工作区\)/);
  await handOver(t.core, again);
  assert.match(t.forwarded[0]!.text, /\n\(这句话原本 @ 的是 服务端开发-小降, 上一个对话拒接或工作区未装, 已按接入说明规范初始化新对话重接, 原活转给你\)$/);

  t.store.bridge({ gid: again.id, seq: 25783, room: ROOM, gateway: "gw", mid: "m2", state: "failed", reason: DECLINE, at: NOW - 60_000, done: NOW - 5 });
  assert.equal(await swapDeclined(t.core, { gid: again.id, seq: 25783 }), "服务端开发-小寻", "重接过再拒换人");
  assert.equal(t.decided.length, 1);
  assert.equal(t.asked[1]!.agentId, "b2");
  assert.equal(t.store.grant(again.id), null);
  const next = t.store.grants(ISSUER).find((x) => x.name === "服务端开发-小寻")! as G;
  assert.deepEqual(next.handover, { seq: 25783, from: "服务端开发-小降", n: 2 });
  assert.match(t.lines[1]!, /回复拒接或工作区未装; 已自动换给 服务端开发-小寻/);
});

test("报到后工作区自检没过 (工作区不通) 也是二次调度: 对账先同一 Agent 带工作区规范初始化重接, 自检过的与过了时间窗的不动", async () => {
  const t = setup();
  noteBase(new URL("https://aioa.example.com/api/v1/ctx/me"));
  const g = await t.issue("前端开发-信息流UI续3", "old", { joined: NOW - 3600_000, wsCheck: { ok: false, at: NOW - 600_000, why: "hx-aioa: 本机没装 hxoa" } });
  t.store.bridge({ gid: g.id, seq: 32317, room: ROOM, gateway: "gw", mid: "m3", state: "replied", reason: "", at: NOW - 900_000, done: NOW - 800_000 });
  const b = agentBridgeOf(bridgeGrantOf(g, t.store.bridgeOf(g.id, 32317)), NOW);
  assert.equal(b.state, "error");
  assert.deepEqual(swapDue(g, b, t.store.bridgeOf(g.id, 32317), NOW), { g, why: SWAP_WS_WHY, seq: 32317, decline: true });
  assert.equal(swapDue({ ...g, wsCheck: { ok: true, at: NOW - 600_000 } }, agentBridgeOf(bridgeGrantOf({ ...g, wsCheck: { ok: true, at: NOW - 600_000 } }, null), NOW), null, NOW), null, "自检过了不换");
  const old = { ...g, joined: NOW - AUTO_SWAP_WINDOW_MS - 2, used: NOW - AUTO_SWAP_WINDOW_MS - 1 };
  assert.equal(swapDue(old, agentBridgeOf(bridgeGrantOf(old, null), NOW), null, NOW), null, "过了时间窗没动静的不换");
  assert.equal(await swapLate(t.core, ISSUER, NOW), 1);
  assert.deepEqual(t.asked, [{ gateway: "gw", agentId: "old", room: ROOM, name: "前端开发-信息流UI续3", workspace: true, reconnect: true }]);
  const again = t.store.grants(ISSUER).find((x) => x.name === "前端开发-信息流UI续3")! as G;
  assert.deepEqual(again.handover, { seq: 32317, from: "前端开发-信息流UI续3", n: 1, reinit: true });
  assert.match(t.lines[0]!, /前端开发-信息流UI续3 报到后工作区自检没过; 正在重接: 已给 前端开发-信息流UI续3 规范初始化新对话/);
});

test("对账跳过也写原因 (#2352 线上没报到 141 分钟没换也没原因): 议题等主人点头的不换, 令牌与桥接状态写明没有自动换人与为什么, 群里只说一次", async () => {
  const t = setup();
  noteBase(new URL("https://aioa.example.com/api/v1/ctx/me"));
  const late = await t.issue("产品调研-B站常驻续11", "old", { delivered: NOW - 141 * 60_000 });
  assert.equal(await swapLate(t.core, ISSUER, NOW, () => true), 0);
  assert.ok(t.store.grant(late.id), "等点头的不换, 不收回");
  assert.equal(t.asked.length, 0);
  const g = t.store.grant(late.id)! as G;
  assert.equal(g.autoSwap?.why, "没有自动换人: 议题卡写明在等主人或本人动作, 点头前不换");
  assert.match(agentBridgeOf(bridgeGrantOf(g, null), NOW).reason!, /^接入说明送达 141 分钟没报到.*; 没有自动换人: 议题卡写明在等主人或本人动作/);
  assert.equal(t.lines.length, 1);
  assert.match(t.lines[0]!, /产品调研-B站常驻续11 接入说明送达后没报到; 没有自动换人: 议题卡写明在等主人或本人动作/);
  assert.equal(await swapLate(t.core, ISSUER, NOW + AUTO_SWAP_RETRY_MS + 1, () => true), 0);
  assert.equal(t.lines.length, 1, "结果没变不再在群里说");
  assert.equal(await swapLate(t.core, ISSUER, NOW + 2 * AUTO_SWAP_RETRY_MS + 2), 1, "点头后下一轮照换");
});
