import assert from "node:assert/strict";
import { test } from "node:test";
import type { CtxDispatchBridgeReq, CtxGrant, CtxPerm } from "@hx-aioa/protocol";
import { CloudAgentService } from "../src/cloud-agent/service";
import { CtxStore } from "../src/ctx/store";
import { ApiFail } from "../src/http";
import { memSql } from "./sql";

// #1821 取消重开: 连不上工作区的桥接 Agent 一句话收回旧令牌, 同一网关 Agent 按原群 / 议题 / 名字带工作区重新接;
// 不看议题开没开, 不看它在跑还是待命, 不劝导不复用; 普通派活遇到没带工作区的旧接入也先收回再新接 (存量自动补好)
const env = { TOKEN_SECRET: "s3cret" } as never;
const ISSUER = "u_in";
const OTHER = "u_other";
const ISSUED = "新接到了移组改名这步";

function fakeGateway() {
  const ws = {
    groups: [{ id: "g_root_aioa", name: "AIOA使用中" }, { id: "g1", name: "调度中", parentId: "g_root_aioa" }, { id: "g_root_idle", name: "未使用" }],
    // bot1 网关报忙 (在跑): 普通派活被选人闸门拦, 取消重开照样重接
    bots: [{ id: "bot1", name: "服务端-甲", groupId: "g1", activeAccountId: "a1", activityBusy: true, activityText: "正在跑" } as Record<string, unknown>, { id: "bot2", name: "服务端-乙", groupId: "g1", activeAccountId: "a2" }],
    accounts: { a1: { id: "a1", handle: "one@x.com", platform: "hark" }, a2: { id: "a2", handle: "two@x.com", platform: "hark" } } as Record<string, { id: string; handle: string; platform?: string }>,
  };
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = new URL(String(input)).pathname.replace("/api/v1", "");
    const k = `${init?.method ?? "GET"} ${path}`;
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (k === "GET /health") return Response.json({ ok: true });
    if (k === "GET /workspace") return Response.json({ ok: true, workspace: ws });
    if (k === "GET /quota") return Response.json({ ok: true, quotas: [{ accountId: "a1", quota: { dailyUsed: 10, dailyLimit: 100 } }, { accountId: "a2", quota: { dailyUsed: 10, dailyLimit: 100 } }] });
    if (k === "POST /workspace/metadata") {
      ws.groups = body.groups;
      const byHandle = new Map(Object.values(ws.accounts).map((a) => [a.handle, a.id]));
      for (const b of body.bots as Array<{ matchHandle: string; name: string; groupId: string }>) for (const bot of ws.bots) if (bot.activeAccountId === byHandle.get(b.matchHandle)) Object.assign(bot, { name: b.name, groupId: b.groupId });
      return Response.json({ ok: true });
    }
    return Response.json({ ok: false, error: { message: "没有" } }, { status: 404 });
  };
  return { ws, fetch: fetch as typeof globalThis.fetch };
}

async function setup() {
  const gw = fakeGateway();
  const sql = memSql();
  const svcs = new Map<string, CloudAgentService>();
  const of = (uid: string) => svcs.get(uid) ?? (svcs.set(uid, new CloudAgentService(env, sql, "t_gateway", gw.fetch, "t_sent", "t_delivery", uid)), svcs.get(uid)!);
  const mine = (await of(ISSUER).add({ name: "VPS", base: "https://gw.example.com", token: "tok" }, 1)).id;
  const hub = { of, ownerOf: (g: string) => (g === mine ? ISSUER : null) };
  // 走到铸新令牌那步就记下请求停住: 证明没被劝导, 复用, 选人闸门挡住, 且带了工作区, 范围与名字照旧
  // 切点 ctx.dispatch.bridge 记下派的什么; 走到移组改名 (新接才有, 劝导与复用都在它前面返回) 就停住
  const asked: CtxDispatchBridgeReq[] = [];
  const store = new CtxStore(memSql());
  const handed: { from: string; to?: string; cause?: string }[] = [];
  const aspects = (p: string) =>
    p === "agent.grant.revoke" ? [{ plugin: "t", run: (x: { grant: CtxGrant; cause: string }, next: () => unknown) => (handed.push({ from: x.grant.id, cause: x.cause }), next()) }] :
    p === "agent.grant.handover" ? [{ plugin: "t", run: (x: { from: CtxGrant; to?: CtxGrant }, next: () => unknown) => (handed.push({ from: x.from.id, ...(x.to ? { to: x.to.id } : {}) }), next()) }] :
    p === "ctx.dispatch.bridge" ? [{ plugin: "t", run: (x: { req: CtxDispatchBridgeReq }, next: () => unknown) => (asked.push(x.req), next()) }] : p === "ctx.dispatch.place" ? [{ plugin: "t", run: () => Promise.reject(new Error(ISSUED)) }] : [];
  const core = { l2a: { on: () => true, get: () => hub, aspects }, ctx: { store, revoked: () => undefined } } as never;
  const grant = (perms: CtxPerm[], uid = ISSUER): CtxGrant => ({ id: `ctx_disp_${uid}`, name: "调度", uid, kind: "local", scope: { kind: "room", channel: "1" }, perms, triggers: ["mention"], prefix: "", created: 1, expires: 9e15 });
  // 旧接入: 经网关桥接进来, 没带工作区; topic 不给就是在群里待命
  const old = async (agentId: string, o: Partial<CtxGrant> = {}, topic?: number) => {
    const r = await store.issue(ISSUER, { kind: "cloud-user", name: agentId === "bot1" ? "服务端-甲" : "服务端-乙", scope: { kind: "room", channel: "1", ...(topic ? { topic } : {}) }, perms: ["read", "send"], ttlMs: 86_400_000 });
    const g = { ...store.grant(r.grant.id)!, target: { gateway: mine, agentId, accountId: agentId === "bot1" ? "a1" : "a2" }, delivered: 1, ...o };
    store.update(g);
    return g;
  };
  return { core, store, asked, grant, old, mine, handed };
}

const URL0 = new URL("https://aioa.example.com");
const issuedFail = (e: unknown) => e instanceof ApiFail && e.message.includes("旧接入已取消, 重新接入没成") && e.message.includes(ISSUED);

test("取消重开: 进行中议题里在跑的人 (网关报忙, 没报到) 照样收回旧令牌, 带工作区按原议题原名字重接, 不劝导不复用", async () => {
  const { reconnect } = await import("../src/ctx/reconnect");
  const t = await setup();
  const g = await t.old("bot1", {}, 25402);
  await assert.rejects(reconnect(t.core, URL0, t.grant(["read", "dispatch"]), g), issuedFail);
  assert.equal(t.store.grant(g.id), null, "旧令牌已收回");
  assert.equal(t.asked.length, 1, "走到新接 (移组改名)");
  assert.deepEqual(t.asked[0], { gateway: t.mine, agentId: "bot1", room: "1", topic: 25402, name: "服务端-甲", workspace: true, reconnect: true });
  assert.deepEqual(t.handed, [{ from: g.id, cause: "handover" }, { from: g.id }], "#1899 按 handover 吊销, 新令牌没接成就清掉旧令牌的补授");
});

test("取消重开: 群里待命 (没议题, 已报到) 的也能重开; 别人的 404, 不是经网关接的 409, 没 dispatch 403", async () => {
  const { reconnect, reconnectByCtx } = await import("../src/ctx/reconnect");
  const t = await setup();
  const g = await t.old("bot2", { joined: 2 });
  await assert.rejects(reconnect(t.core, URL0, t.grant(["read", "dispatch"], OTHER), g), (e: ApiFail) => e.status === 404);
  const local = { ...g, id: "ctx_local", target: null };
  await assert.rejects(reconnect(t.core, URL0, t.grant(["read", "dispatch"]), local), (e: ApiFail) => e.status === 409);
  const req = (perms: CtxPerm[]) => ({ core: t.core, grant: t.grant(perms), url: URL0, params: [g.id], req: new Request(URL0, { method: "POST", body: "{}" }) }) as never;
  await assert.rejects(reconnectByCtx(req(["read", "send"])), (e: ApiFail) => e.status === 403);
  assert.ok(t.store.grant(g.id), "拒了的不动旧令牌");
  await assert.rejects(reconnectByCtx(req(["read", "dispatch"])), issuedFail);
  assert.equal(t.store.grant(g.id), null);
  assert.deepEqual([t.asked[0]!.room, t.asked[0]!.topic, t.asked[0]!.workspace], ["1", undefined, true], "原样回群里待命");
});

// #2209 (群议题 #31639): 接在项目, 域, 工作区范围的网关 Agent 取消重开以前报 "它不是接在群或议题里的 Agent"; 现在按原范围原名字重颁
for (const scope of [{ kind: "project", id: "j:p1" }, { kind: "domain", id: "d:d1" }, { kind: "workspace", id: "w:w1" }] as const) {
  test(`取消重开: ${scope.kind} 范围的网关 Agent 按原范围重接, 不再拒`, async () => {
    const { reconnect } = await import("../src/ctx/reconnect");
    const t = await setup();
    const g = await t.old("bot2", { joined: 2, scope });
    await assert.rejects(reconnect(t.core, URL0, t.grant(["read", "dispatch"]), g), issuedFail);
    assert.equal(t.store.grant(g.id), null, "旧令牌已收回");
    assert.deepEqual([t.asked[0]!.scope, t.asked[0]!.name, t.asked[0]!.reconnect, t.asked[0]!.topic], [scope, "服务端-乙", true, undefined], "范围与名字照旧");
  });
}

test("存量自动补好: 带工作区派活遇到同一人没带工作区的旧接入 (已报到空闲), 先收回再新接, 不原样复用; 不带工作区的照旧复用", async () => {
  const { bridgeCore } = await import("../src/ctx/dispatch");
  const { aop } = await import("../src/aop/run");
  const t = await setup();
  const g = await t.old("bot2", { joined: 2, anchor: "p_a2" }, 7);
  const run = (req: CtxDispatchBridgeReq) => aop.run(t.core, "ctx.dispatch.bridge", { grant: t.grant(["read", "dispatch"]), req }, bridgeCore(t.core, URL0));
  const reused = await run({ gateway: t.mine, agentId: "bot2", room: "1", topic: 7, name: "服务端-乙", readonly: true });
  assert.deepEqual([reused.grant.id, reused.reused], [g.id, { from: 7 }], "只读派活同议题照旧复用");
  const { noteFail, refusedOf } = await import("../src/ctx/dispatch-fail");
  assert.equal(await noteFail(t.core, g, { room: "1", seq: 3, reason: "它回复工作区没开", decline: "no_workspace", said: "我这边工作区没开, 接不了" }), "no_workspace");
  assert.equal(refusedOf(t.core, ISSUER).size, 0, "#2024: 回复说工作区没开只是字眼, 不进不再派");
  await assert.rejects(run({ gateway: t.mine, agentId: "bot2", room: "1", topic: 9, name: "服务端-乙", workspace: true }), (e: Error) => e.message.includes(ISSUED));
  assert.equal(t.store.grant(g.id), null, "没带工作区的旧令牌收回");
  const { failRows } = await import("../src/ctx/dispatch-fail");
  assert.equal(failRows(t.core, ISSUER).filter((r) => r.kind === "no_workspace").length, 0, "带工作区接: 工作区没开 那条清掉");
  assert.deepEqual([t.asked.at(-1)!.workspace, t.asked.at(-1)!.topic, t.asked.at(-1)!.reconnect], [true, 9, undefined]);
});

test("人员池标出工作区不通 (#2024 wsBlockOf): 没带工作区的标, 带了的不标", async () => {
  const { liveBridges } = await import("../src/ctx/pool");
  const t = await setup();
  await t.old("bot2", { joined: 2 });
  await t.old("bot1", { joined: 2, workspace: true });
  const by = new Map(liveBridges(t.core, ISSUER, Date.now()).map((x) => [x.g.target!.agentId, x.b.wsBlock]));
  assert.deepEqual([by.get("bot2"), by.get("bot1")], ["工作区不通: 接入时没带工作区", undefined]);
});
