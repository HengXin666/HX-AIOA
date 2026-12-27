import assert from "node:assert/strict";
import { test } from "node:test";
import { agentBridgeOf, bridgeGrantOf, bridgeWorking, declineOf, dispatchRefused, parseCtxWsCheck, pickBlock, wsBlockOf, type CtxGrant } from "@hx-aioa/protocol";
import { CtxStore } from "../src/ctx/store";
import { checkWorkspace } from "../src/ctx/workspaces";
import { failRows, noteFail, refusedOf } from "../src/ctx/dispatch-fail";
import { memSql } from "./sql";

// #2024 (群议题 #27878): 能不能干活的工作区只问 wsBlockOf; 自检真连过的压过令牌字段与回复字眼, 回复说工作区没开不进 "不再派"
const ISSUER = "u_in";
const NOW = 1_000_000;
const grant = (o: Partial<CtxGrant> = {}): CtxGrant => ({ id: "ctx_b1", name: "服务端-乙", uid: ISSUER, kind: "cloud-user", scope: { kind: "room", channel: "1", topic: 7 }, perms: ["read", "send"], triggers: ["mention"], prefix: "", created: 1, expires: 9e15, target: { gateway: "gw", agentId: "bot2" }, joined: 2, ...o });

test("一处判据: 自检结论优先, 没自检时没带工作区算不通, 带了的不拦", () => {
  assert.equal(wsBlockOf({ workspace: true }), undefined, "带了工作区还没自检: 不拦, 等报到后的自检");
  assert.equal(wsBlockOf({}), "工作区不通: 接入时没带工作区");
  assert.equal(wsBlockOf({ workspace: true, wsCheck: { ok: false, at: 1, why: "hx-aioa: 登录没过: denied" } }), "工作区不通: hx-aioa: 登录没过: denied", "带了工作区但真连没过");
  assert.equal(wsBlockOf({ wsCheck: { ok: true, at: 1, ws: ["hx-aioa"] } }), undefined, "真连过了压过令牌字段");
});

test("桥接状态, 在干活, 可派都读它: 自检没过的报到后是异常带一键修复, 不算在干活, 不可派", () => {
  const last = { gid: "ctx_b1", seq: 9, room: "1", gateway: "gw", mid: "m9", state: "forwarded" as const, reason: "", at: NOW - 1000 };
  const bad = bridgeGrantOf(grant({ workspace: true, wsCheck: { ok: false, at: NOW, why: "hx-aioa: 拉代码 (git ls-remote origin)没过: denied" } }), last);
  const b = agentBridgeOf(bad, NOW);
  assert.equal(b.state, "error");
  assert.match(b.reason!, /^工作区不通: .*一键修复: 取消并重新接入 \(hxaioa ctx reconnect ctx_b1\)$/);
  assert.equal(bridgeWorking({ ...b, state: "working" }), false, "工作区不通的回合在跑也不算在干活");
  assert.match(pickBlock({ gateway: "gw", agentId: "bot2", busy: false, bridge: b }) ?? "", /^工作区不通/);
  const ok = agentBridgeOf(bridgeGrantOf(grant({ workspace: true, wsCheck: { ok: true, at: NOW } }), null), NOW);
  assert.deepEqual([ok.state, ok.wsBlock], ["idle", undefined]);
  const old = agentBridgeOf(bridgeGrantOf(grant(), null), NOW);
  assert.deepEqual([old.state, old.wsBlock], ["idle", "工作区不通: 接入时没带工作区"], "没带工作区的旧接入照旧状态, 标原因, 派活时 dropStale 收回重接");
});

test("回复说工作区没开: 照认这一类记次数, 但不是拒接 (不进不再派)", () => {
  assert.equal(declineOf("我这边工作区没开, 接不了")?.kind, "no_workspace");
  assert.equal(dispatchRefused("no_workspace"), false);
  assert.equal(dispatchRefused("policy_refused"), true);
});

test("自检回报的入参: 没过必须写原因, 原因与工作区名截短", () => {
  assert.equal(parseCtxWsCheck({ ok: false }), "没过时要写 why");
  assert.deepEqual(parseCtxWsCheck({ ok: true, ws: ["hx-aioa", 3, ""] }), { ok: true, ws: ["hx-aioa"] });
  assert.equal((parseCtxWsCheck({ ok: false, why: "x".repeat(500) }) as { why: string }).why.length, 200);
});

test("切点 agent.workspace.check 的 core: 写进调用者令牌, 过了清掉以前因字眼记的工作区没开", async () => {
  const store = new CtxStore(memSql());
  const core = { l2a: { on: () => true, get: () => null, aspects: () => [] }, ctx: { store, revoked: () => undefined }, users: { ownerId: () => ISSUER }, sockets: { onlineUids: () => new Set() } } as never;
  const r = await store.issue(ISSUER, { kind: "cloud-user", name: "服务端-乙", scope: { kind: "room", channel: "1", topic: 7 }, perms: ["read", "send"], ttlMs: 86_400_000 });
  const g: CtxGrant = { ...r.grant, target: { gateway: "gw", agentId: "bot2" }, workspace: true, joined: 2 };
  store.update(g);
  await noteFail(core, g, { room: "1", seq: 3, reason: "它回复工作区没开", decline: "no_workspace", said: "报告里提到工作区没开, 接不了" });
  assert.equal(failRows(core, ISSUER).length, 1);
  assert.equal(refusedOf(core, ISSUER).size, 0, "字眼不进不再派");
  await checkWorkspace(core, { grant: g, check: { ok: false, at: NOW, why: "hx-aioa: 登录没过" } });
  assert.equal(wsBlockOf(store.grant(g.id)!), "工作区不通: hx-aioa: 登录没过");
  assert.equal(failRows(core, ISSUER).length, 1, "没过不清");
  await checkWorkspace(core, { grant: g, check: { ok: true, at: NOW + 1, ws: ["hx-aioa"] } });
  assert.equal(wsBlockOf(store.grant(g.id)!), undefined);
  assert.equal(failRows(core, ISSUER).length, 0, "真连过了, 以前的误判清掉");
});
