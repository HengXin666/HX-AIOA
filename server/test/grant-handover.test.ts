import assert from "node:assert/strict";
import { test } from "node:test";
import { PATH_CTX_WORKSPACES_GRANT } from "@hx-aioa/protocol";
import { revokeGrant } from "../src/ctx/grant-points";
import { handleCtx } from "../src/ctx/route";
import { handoverGrant } from "../src/ctx/workspaces";
import { BASE as HUB } from "./chat-core";
import { BINDS, SPACES, setup } from "./hxoa-logical-setup";

// #1899: 补授过第二个工作区的令牌被自动换人 (#1853) 或取消重开 (#1821) 换掉时, 授权跟到新令牌, 新令牌查清单当场带 login
async function harness() {
  const t = await setup(structuredClone(SPACES), BINDS);
  const pm = await t.issue({ name: "PM", perms: ["read", "send", "provision"] });
  const old = await t.issue({ name: "小授" });
  const grant = async (to: string, add: string[]) => {
    const url = new URL(HUB + PATH_CTX_WORKSPACES_GRANT);
    const res = await handleCtx(t.core, new Request(url, { method: "POST", headers: { Authorization: `Bearer ${pm.token}` }, body: JSON.stringify({ to, add }) }), url);
    assert.equal(res.status, 200, await res.clone().text());
  };
  const login = async (token: string, profile: string) => (await t.list(token)).body.workspaces.find((w) => w.profile === profile)?.login;
  return { t, old, grant, login };
}

test("换令牌: 旧令牌补授的工作区跟到同一颁发人的新令牌, 新令牌查清单当场带 login, 旧令牌的连接令牌收回", async () => {
  const h = await harness();
  await h.grant("小授", ["HX-AIOA"]);
  assert.match((await h.login(h.old.token, "hx-aioa"))!, /--login hx_conn_/, "补授后旧令牌带登录");
  const fresh = await h.t.issue({ name: "小授-接手", workspace: false });
  assert.equal(await h.login(fresh.token, "hx-aioa"), undefined, "换之前新令牌只有映射, 不给登录");
  const before = h.t.f.live.size;
  await revokeGrant(h.t.core, h.old.grant, "handover");
  assert.ok(h.t.f.live.size < before, "旧令牌的连接令牌照收");
  const out = await handoverGrant(h.t.core, { from: h.old.grant, to: h.t.core.ctx.store.grant(fresh.grant.id)! });
  assert.equal(out.carried.length, 1);
  assert.equal(h.t.core.ctx.store.grant(fresh.grant.id)!.workspace, true, "新令牌开了工作区标记");
  assert.match((await h.login(fresh.token, "hx-aioa"))!, /--login hx_conn_/, "换完新令牌当场带登录");
  assert.equal(h.t.hub.grantWs.rows(h.old.grant.id).length, 0, "旧令牌不留直授行");
});

test("换令牌: 新令牌没接成只清旧行; 不同颁发人不搬; 普通吊销照旧删直授", async () => {
  const h = await harness();
  await h.grant("小授", ["HX-AIOA"]);
  await revokeGrant(h.t.core, h.old.grant, "handover");
  assert.equal(h.t.hub.grantWs.rows(h.old.grant.id).length, 1, "handover 吊销先留着直授行");
  assert.deepEqual((await handoverGrant(h.t.core, { from: h.old.grant })).carried, []);
  assert.equal(h.t.hub.grantWs.rows(h.old.grant.id).length, 0, "没有新令牌就清掉");

  const b = await h.t.issue({ name: "小验" });
  await h.grant("小验", ["HX-AIOA"]);
  const other = await h.t.issue({ name: "外人" }, "u_in");
  await revokeGrant(h.t.core, b.grant, "handover");
  assert.deepEqual((await handoverGrant(h.t.core, { from: b.grant, to: other.grant })).carried, [], "别人颁发的新令牌不搬");
  assert.equal(h.t.hub.grantWs.rows(other.grant.id).length, 0);
  assert.equal(h.t.hub.grantWs.rows(b.grant.id).length, 0);

  const c = await h.t.issue({ name: "小续" });
  await h.grant("小续", ["HX-AIOA"]);
  await revokeGrant(h.t.core, c.grant, "revoke");
  assert.equal(h.t.hub.grantWs.rows(c.grant.id).length, 0, "普通吊销删直授");
});

test("换令牌: 新令牌已有同一工作区的直授时不重复, 原有的在前", async () => {
  const h = await harness();
  await h.grant("小授", ["HX-AIOA"]);
  const fresh = await h.t.issue({ name: "小授-接手" });
  await h.grant("小授-接手", ["HX-AIOA"]);
  await revokeGrant(h.t.core, h.old.grant, "handover");
  const out = await handoverGrant(h.t.core, { from: h.old.grant, to: fresh.grant });
  assert.deepEqual([out.carried, h.t.hub.grantWs.rows(fresh.grant.id).length], [[], 1]);
  assert.match((await h.login(fresh.token, "hx-aioa"))!, /--login hx_conn_/);
});
