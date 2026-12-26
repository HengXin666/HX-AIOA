import assert from "node:assert/strict";
import { test } from "node:test";
import { PATH_CTX_WORKSPACES_GRANT, type CtxWsGranted } from "@hx-aioa/protocol";
import { handleCtx } from "../src/ctx/route";
import { BASE as HUB } from "./chat-core";
import { BINDS, LOCAL, SPACES, VPS, setup } from "./hxoa-logical-setup";

// #1726: 调度方 (带 provision) 给同一颁发人颁发的已接入令牌补授第二个工作区, 不等人点浮窗; 对方再查清单当场带登录
async function harness() {
  const t = await setup(structuredClone(SPACES), BINDS);
  const pm = await t.issue({ name: "PM", perms: ["read", "send", "provision"] });
  const worker = await t.issue({ name: "小汀" });
  const post = async (body: unknown, token = pm.token) => {
    const url = new URL(HUB + PATH_CTX_WORKSPACES_GRANT);
    const res = await handleCtx(t.core, new Request(url, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }), url);
    return { status: res.status, body: (await res.json()) as CtxWsGranted & { error?: string } };
  };
  const login = async (profile: string) => (await t.list(worker.token)).body.workspaces.find((w) => w.profile === profile)?.login;
  return { t, pm, worker, post, login };
}

test("转授: 调度方按名字给已接入的令牌补第二个工作区, 对方再查清单当场带 login; 重跑幂等", async () => {
  const h = await harness();
  assert.equal(await h.login("hx-aioa"), undefined, "补授前: 经映射只列不给登录");
  const r = await h.post({ to: "小汀", add: ["HX-AIOA"] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.to.id, h.worker.grant.id);
  assert.equal(r.body.added.length, 1);
  assert.match((await h.login("hx-aioa"))!, /--login hx_conn_/, "补授后当场带登录");
  const again = await h.post({ to: h.worker.grant.id, add: ["hx-aioa"] });
  assert.deepEqual([again.status, again.body.added, again.body.workspaces.length], [200, [], 1], "按 id 与 profile 重跑不重复");
});

test("转授: drop 当场收回那台上的连接令牌", async () => {
  const h = await harness();
  await h.post({ to: "小汀", add: ["HX-AIOA"] });
  assert.ok(await h.login("hx-aioa"));
  const n = h.t.f.live.size;
  const r = await h.post({ to: "小汀", drop: ["HX-AIOA"] });
  assert.deepEqual([r.status, r.body.workspaces], [200, []]);
  assert.equal(await h.login("hx-aioa"), undefined);
  assert.ok(h.t.f.live.size < n, "连接令牌收回");
});

test("转授的边界: 要 provision; 只授自己清单里有的; 目标要同颁发人且不是自己", async () => {
  const h = await harness();
  assert.equal((await h.post({ to: "PM", add: ["HX-AIOA"] }, h.worker.token)).status, 403, "没有 provision");
  assert.equal((await h.post({ to: "小汀", add: ["别的仓"] })).status, 400, "调度方自己清单里没有的不能授");
  assert.equal((await h.post({ to: "PM", add: ["HX-AIOA"] })).status, 404, "不能授给自己");
  const other = await h.t.issue({ name: "外人" }, "u_in");
  assert.equal((await h.post({ to: other.grant.id, add: ["HX-AIOA"] })).status, 404, "别人颁发的令牌当不存在");
  assert.equal(h.t.hub.grantWs.rows(other.grant.id).length, 0);
  assert.equal((await h.post({ to: "小汀" })).status, 400, "add 与 drop 至少一个");
});

// #1767 线上: 调度方清单里有那项 (映射绑定, 读不到状态时按快照补候选), 转授时另读颁发人机器读不到就误报 403 "不在颁发人自己的机器上"
test("转授: 当时两台都读不到 /state 也照调度方清单的来源授, 恢复后对方清单带 login", async () => {
  const h = await harness();
  h.t.f.stateFail.add(LOCAL);
  h.t.f.stateFail.add(VPS);
  const r = await h.post({ to: "小汀", add: ["hx-aioa"] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.added.length, 1);
  h.t.f.stateFail.clear();
  assert.match((await h.login("hx-aioa"))!, /--login hx_conn_/, "恢复后被授方当场带登录");
});

test("转授的边界: 清单里那项来自别人的机器 (映射主人不是颁发人) 照旧 403, 不写直授", async () => {
  const h = await harness();
  const pm = await h.t.issue({ name: "PM2", perms: ["read", "send", "provision"] }, "u_in");
  const worker = await h.t.issue({ name: "小汀2" }, "u_in");
  const r = await h.post({ to: worker.grant.id, add: ["hx-aioa"] }, pm.token);
  assert.equal(r.status, 403, JSON.stringify(r.body));
  assert.match(r.body.error ?? "", /别人的机器/);
  assert.equal(h.t.hub.grantWs.rows(worker.grant.id).length, 0);
});
