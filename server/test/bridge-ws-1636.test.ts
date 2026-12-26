import assert from "node:assert/strict";
import { test } from "node:test";
import type { CtxDispatchBridgeReq, CtxDispatchBridged, CtxGrant } from "@hx-aioa/protocol";
import { aop } from "../src/aop/run";
import { ApiFail } from "../src/http";
import { bridgeWs, wsLanded } from "../src/ctx/pool";
import { BINDS, G1, SPACES, setup } from "./hxoa-logical-setup";

// #1636 调度接人默认带工作区: 漏写 --workspace 不再接进来一个干不了活的人; 只读要明说; 带不上当场拦
const ISSUER: CtxGrant["perms"] = ["read", "listen", "send", "dispatch", "register", "provision"];
const BODY = { gateway: "gw", agentId: "bot1", room: G1, name: "前端开发-甲" };
// 改前 parseBridge 的工作区一项: 只有显式 true 才带
const oldWs = (b: Record<string, unknown>) => (b.workspace === true ? { workspace: true as const } : {});

async function bridged(uid = "u_pa") {
  const t = await setup(SPACES, BINDS);
  const parent = (await t.issue({ perms: ISSUER, workspace: false, name: "调度" }, uid)).grant;
  const old = await t.issue({ perms: ["read", "send"], workspace: false, name: "旧令牌" });
  let called = 0;
  const run = (req: CtxDispatchBridgeReq, grant = old.grant) =>
    aop.run(t.core, "ctx.dispatch.bridge", { grant: parent, req }, async (): Promise<CtxDispatchBridged> => (called++, { grant, delivered: true, reused: {} }));
  return { t, old, run, calls: () => called };
}

const fail = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    assert.ok(e instanceof ApiFail);
    return e;
  }
  assert.fail("应当报错");
};

test("#1636 改前: 命令行没写 --workspace, 老接入原样复用进新议题, 没工作区也没 dispatch (干不了活)", async () => {
  const { t, old, run } = await bridged();
  await run({ ...BODY, ...oldWs(BODY) });
  const g = t.core.ctx.store.grant(old.grant.id)!;
  assert.deepEqual([g.perms.includes("dispatch"), !!g.workspace], [false, false]);
});

test("#1636 改后: 同样的请求体默认带工作区, 老接入就地补上工作区与 dispatch", async () => {
  const { t, old, run } = await bridged();
  assert.deepEqual(bridgeWs(BODY), { workspace: true });
  await run({ ...BODY, ...bridgeWs(BODY) });
  const g = t.core.ctx.store.grant(old.grant.id)!;
  assert.deepEqual([g.perms.includes("dispatch"), g.workspace], [true, true]);
});

test("#1636 只写 workspace: false 不写 readonly: 400 说清要 --readonly; 明说只读才接成只读", async () => {
  const e = await fail(Promise.resolve().then(() => bridgeWs({ ...BODY, workspace: false })));
  assert.equal(e.status, 400);
  assert.match(e.message, /readonly/);
  assert.match(e.message, /推不了分支/);
  assert.deepEqual(bridgeWs({ ...BODY, workspace: false, readonly: true }), { readonly: true });
  const { t, old, run } = await bridged();
  await run({ ...BODY, readonly: true });
  assert.equal(t.core.ctx.store.grant(old.grant.id)!.perms.includes("dispatch"), false, "只读的照旧只有 read,send");
});

test("#1636 群没有工作区映射: 接人前 422 说清, 不进核心 (不移组不改名不发令牌)", async () => {
  const { run, calls } = await bridged();
  const e = await fail(run({ ...BODY, room: "9009", workspace: true }));
  assert.equal(e.status, 422);
  assert.match(e.message, /没有工作区映射/);
  assert.match(e.message, /--readonly/);
  assert.equal(calls(), 0);
});

test("#1636 映射不在调度令牌颁发人名下: 422, 不接人", async () => {
  const { run, calls } = await bridged("u_in");
  const e = await fail(run({ ...BODY, workspace: true }));
  assert.equal(e.status, 422);
  assert.match(e.message, /不在调度令牌颁发人名下/);
  assert.equal(calls(), 0);
});

test("#1636 兜底: 要了工作区结果却没工作区标记, 新接的当场收回并 422, 复用的 422 不原样放过", async () => {
  const { t, old } = await bridged();
  const fresh = await t.issue({ perms: ["read", "send"], workspace: false, name: "新接的" });
  const req = { ...BODY, workspace: true as const };
  const e1 = await fail(wsLanded(t.core, req, { grant: fresh.grant, delivered: true }));
  assert.equal(e1.status, 422);
  assert.match(e1.message, /已收回/);
  assert.equal(t.core.ctx.store.grant(fresh.grant.id), null, "新接的令牌已收回");
  const e2 = await fail(wsLanded(t.core, req, { grant: old.grant, delivered: true, reused: {} }));
  assert.match(e2.message, /老接入, 没原样复用/);
  assert.ok(t.core.ctx.store.grant(old.grant.id), "复用的不收回");
  const ok = { grant: { ...old.grant, workspace: true }, delivered: true as const };
  assert.equal(await wsLanded(t.core, req, ok), ok);
  const ro = { grant: old.grant, delivered: true as const };
  assert.equal(await wsLanded(t.core, { ...BODY, readonly: true }, ro), ro, "只读的不拦");
});
