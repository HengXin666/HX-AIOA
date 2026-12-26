import assert from "node:assert/strict";
import { test } from "node:test";
import { hxoaAgentWsPath, hxoaGrantWsPath, type CtxGrantIssued, type HxoaAgentWsRead } from "@hx-aioa/protocol";
import { call } from "./chat-core";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { GRANT_WS_ROUTES } from "../src/hxoa/grant-ws";
import { ApiFail } from "../src/http";
import { LOCAL, SPACES, setup } from "./hxoa-logical-setup";

// #1692: 调度方桥接进来的 Agent 没接网关账号, 对话页浮窗 (按账号) 找不到它的令牌; 颁发人在群资料的管理弹层按令牌补授第二个工作区
const KEY_AIOA = "github.com/hengxin666/hx-aioa";
const v1 = (p: string) => p.replace("/api/v1", "");

/** 主人 (u_pa) 颁发的桥接令牌: 接时没开工作区, target 只有网关与 Agent (bridgeCore 里 accountId 可空); 映射只绑本机的 HX-Home。 */
async function bridged() {
  const t = await setup(SPACES, [{ host: LOCAL, ws: "a2" }]);
  const own = (await t.req("u_pa", CTX_GRANT_ROUTES, "POST", "/ctx-grants", { kind: "cloud-user", product: "muse", scope: { kind: "room", channel: "1001" }, perms: ["read", "listen", "send"] })).body as unknown as CtxGrantIssued;
  t.core.ctx.store.update({ ...t.core.ctx.store.grant(own.grant.id)!, target: { gateway: "botark", agentId: "bot9" } });
  const path = v1(hxoaGrantWsPath(own.grant.id));
  const read = (uid = "u_pa") => t.req(uid, GRANT_WS_ROUTES, "GET", path) as Promise<{ status: number; body: unknown }>;
  const put = (keys: string[], uid = "u_pa") => t.req(uid, GRANT_WS_ROUTES, "PUT", path, { keys }) as Promise<{ status: number; body: unknown }>;
  return { ...t, own, path, read, put };
}

test("颁发人按令牌补授: 勾上即给登录, 取消当场收回; 账号浮窗照旧找不到这把", async () => {
  const t = await bridged();
  const before = await t.list(t.own.token);
  assert.deepEqual(before.body.workspaces.map((w) => w.profile), ["hx-home"], "补授前只有经映射的");
  const r = await t.read();
  assert.equal(r.status, 200);
  const b = r.body as HxoaAgentWsRead;
  assert.deepEqual(b.grants.map((g) => g.id), [t.own.grant.id]);
  assert.equal(b.workspaces.find((w) => w.key === KEY_AIOA)!.on, false);
  const acc = (await t.req("u_pa", GRANT_WS_ROUTES, "GET", v1(hxoaAgentWsPath("botark", "acc1")))).body as HxoaAgentWsRead;
  assert.deepEqual(acc.grants, [], "按账号的浮窗不认没接账号的令牌 (行为不变)");

  assert.equal((await t.put([KEY_AIOA])).status, 200);
  assert.equal(t.core.ctx.store.grant(t.own.grant.id)!.workspace, true, "勾了就开工作区标记");
  const after = await t.list(t.own.token);
  const aioa = after.body.workspaces.find((w) => w.profile === "hx-aioa")!;
  assert.match(aioa.login!, /--login hx_conn_/, "补授的那项下一次查清单就有登录");
  assert.ok(t.f.live.size > 0);

  assert.equal((await t.put([])).status, 200);
  assert.equal(t.f.live.size, 0, "取消即收回各台的连接令牌");
  assert.deepEqual((await t.list(t.own.token)).body.workspaces.map((w) => w.profile), ["hx-home"]);
});

test("只有颁发人本人: 别的成员 404, 不是账号本人 403, 过期与读不到的键照拒", async () => {
  const t = await bridged();
  assert.equal((await t.read("u_in")).status, 404, "别人颁发的令牌当不存在");
  assert.equal((await t.put([KEY_AIOA], "u_in")).status, 404);
  assert.equal(t.hub.grantWs.rows(t.own.grant.id).length, 0);
  const anon = await call(t.core, GRANT_WS_ROUTES, { owner: false, key: { id: "hxk_bot", scopes: [], channels: [] } as never }, "PUT", hxoaGrantWsPath(t.own.grant.id), { keys: [KEY_AIOA] }).catch((e: unknown) => (e instanceof ApiFail ? { status: e.status } : Promise.reject(e)));
  assert.equal(anon.status, 403, "没有账号身份 (Agent 的密钥) 不能给任何令牌授权");
  assert.equal((await t.req("u_pa", GRANT_WS_ROUTES, "GET", v1(hxoaGrantWsPath("ctx_none")))).status, 404);
  assert.equal((await t.put(["github.com/x/none"])).status, 400);
  t.core.ctx.store.update({ ...t.core.ctx.store.grant(t.own.grant.id)!, expires: Date.now() - 1 });
  assert.equal((await t.put([KEY_AIOA])).status, 404, "过期的不能补");
});
