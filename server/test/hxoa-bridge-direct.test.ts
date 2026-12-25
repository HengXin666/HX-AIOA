import assert from "node:assert/strict";
import { test } from "node:test";
import type { CtxDispatchBridged, CtxGrant } from "@hx-aioa/protocol";
import { aop } from "../src/aop/run";
import { BINDS, G1, LOCAL, SPACES, VPS, setup } from "./hxoa-logical-setup";

// #1484: 主人用调度令牌带工作区接入 (dispatch-bridge, workspace: true), 新接与复用旧令牌都当场给 dispatch 并记直授, 清单给登录
const ISSUER: CtxGrant["perms"] = ["read", "listen", "send", "dispatch", "register", "provision"];

async function bridged(perms: CtxGrant["perms"] = ISSUER) {
  const t = await setup(SPACES, BINDS);
  const parent = (await t.issue({ perms, workspace: false, name: "调度" })).grant;
  // 旧令牌: 之前桥接进来时只有 read,send, 没开工作区
  const old = await t.issue({ perms: ["read", "send"], workspace: false, name: "旧令牌" });
  const run = (workspace: boolean, grant = old.grant) =>
    aop.run(t.core, "ctx.dispatch.bridge", { grant: parent, req: { gateway: "gw", agentId: "bot1", room: G1, name: grant.name, ...(workspace ? { workspace: true } : {}) } }, async (): Promise<CtxDispatchBridged> => ({ grant, delivered: true, reused: {} }));
  const login = async (token: string) => (await t.list(token, "?prompt=hx-aioa")).body.workspaces.find((w) => w.profile === "hx-aioa");
  return { t, parent, old, run, login };
}

test("#1484 复用旧令牌带工作区: 令牌不换, 就地补 dispatch 与工作区标记, 清单给登录与提示词", async () => {
  const { t, old, run, login } = await bridged();
  assert.equal((await login(old.token))?.login, undefined, "修前: 旧令牌拿不到登录");
  const r = await run(true);
  assert.equal(r.grant.id, old.grant.id, "不铸新令牌");
  const g = t.core.ctx.store.grant(old.grant.id)!;
  assert.deepEqual([g.perms.includes("dispatch"), g.workspace], [true, true]);
  const w = await login(old.token);
  assert.match(w?.login ?? "", /--login hx_conn_t\d+_/);
  assert.ok(w?.prompt, "给连接提示词");
});

test("#1484 不带工作区的桥接照旧: 只有 read,send, 不记直授, 不给登录", async () => {
  const { t, old, run } = await bridged();
  await run(false);
  const g = t.core.ctx.store.grant(old.grant.id)!;
  assert.deepEqual(g.perms, ["read", "send"]);
  assert.equal(t.hub.grantWs.rows(old.grant.id).length, 0);
});

test("#1484 调度令牌自己没有 dispatch 时不补开 (权限不超过接入人), 也不记直授", async () => {
  const { t, old, run, login } = await bridged(["read", "send"]);
  await run(true);
  assert.equal(t.core.ctx.store.grant(old.grant.id)!.perms.includes("dispatch"), false);
  assert.equal(t.hub.grantWs.rows(old.grant.id).length, 0);
  assert.equal((await login(old.token))?.login, undefined);
});

test("#1484 已有直授保留: 就地补开只加没有的项, 原来那项不被冲掉", async () => {
  const { t, old, run } = await bridged();
  const keep = { key: "keep", conn: "c_other", ws: "w9", name: "原来的", host: "h", path: "/p" };
  t.hub.grantWs.set(old.grant.id, "u_pa", [keep]);
  await run(true);
  const rows = t.hub.grantWs.rows(old.grant.id);
  assert.ok(rows.some((r) => r.key === "keep"), "原直授还在");
  assert.equal(rows.length, 1 + BINDS.length);
  await run(true);
  assert.equal(t.hub.grantWs.rows(old.grant.id).length, 1 + BINDS.length, "重复调度不重复记");
});

test("#1484 新接带工作区 (令牌颁成 read,send): 切点结果里的新令牌同样补 dispatch 与直授, 清单给登录", async () => {
  const { t, run, login } = await bridged();
  const fresh = await t.issue({ perms: ["read", "send"], name: "新接的" });
  assert.equal((await login(fresh.token))?.login, undefined, "修前: 新接只列名称");
  await run(true, fresh.grant);
  assert.ok(t.core.ctx.store.grant(fresh.grant.id)!.perms.includes("dispatch"));
  assert.match((await login(fresh.token))?.login ?? "", /--login hx_conn_t\d+_/);
});

test("同一仓库在两台机器上的绑定共用一个逻辑键: 补开不撞直授表主键, 一行直授两台都认", async () => {
  const t = await setup(SPACES, [
    { host: LOCAL, ws: "a1" },
    { host: VPS, ws: "b1" },
  ]);
  const parent = (await t.issue({ perms: ISSUER, workspace: false, name: "调度" })).grant;
  const old = await t.issue({ perms: ["read", "send"], workspace: false, name: "旧令牌" });
  await t.list(old.token);
  const keys = t.hub.mappings.all()[0]!.binds.map((b) => b.key);
  assert.ok(keys[0] && keys[0] === keys[1], "两台绑定学到同一个逻辑键");
  await aop.run(t.core, "ctx.dispatch.bridge", { grant: parent, req: { gateway: "gw", agentId: "bot1", room: G1, name: old.grant.name, workspace: true } }, async (): Promise<CtxDispatchBridged> => ({ grant: old.grant, delivered: true, reused: {} }));
  assert.equal(t.hub.grantWs.rows(old.grant.id).length, 1);
  const ws = (await t.list(old.token)).body.workspaces;
  assert.ok(ws.length && ws.every((w) => !!w.login), "直授后清单给登录");
});
