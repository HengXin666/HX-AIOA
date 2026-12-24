import assert from "node:assert/strict";
import { test } from "node:test";
import { BINDS, LOCAL, SPACES, setup } from "./hxoa-logical-setup";

// #1316: 工作区清单的登录串只给直授的项; 只经映射解析到的 (哪怕授权上带了工作区标记) 只列名称与状态, 已暴露的连接令牌收回

test("只读只发的接入经映射看到的工作区: 有名称与在线状态, 没有登录与提示词, 说明没直授", async () => {
  const t = await setup(SPACES, BINDS);
  const g = await t.issue({ perms: ["read", "send"] });
  const a = (await t.list(g.token, "?prompt=hx-aioa")).body;
  assert.equal(a.granted, true);
  assert.deepEqual(a.workspaces.map((w) => [w.profile, w.pick.online]), [["hx-aioa", true], ["hx-home", true]]);
  for (const w of a.workspaces) {
    assert.equal(w.login, undefined);
    assert.equal(w.prompt, undefined);
    assert.match(w.note ?? "", /没有直授给你/);
  }
  assert.doesNotMatch(JSON.stringify(a), /hx_conn_/, "整个回应里没有连接令牌");
});

test("已暴露的轮换: 接入时封存的连接令牌不在线就收回; 正连着的留到下线后再收", async () => {
  const t = await setup(SPACES, BINDS);
  const g = await t.issue({ perms: ["read", "send"] });
  const mine = () => [...t.f.live.keys()];
  const [busy, ...rest] = mine();
  assert.ok(busy && rest.length, "接入时每个绑定各封存一把");
  t.f.online.add(busy);
  await t.list(g.token);
  assert.deepEqual(mine(), [busy], "不在线的当场收回, 正连着的不断");
  t.f.online.delete(busy);
  await t.list(g.token);
  assert.deepEqual(mine(), [], "下线后再查就收回");
});

test("直授的照常给登录; 同一把令牌经映射的另一项不给", async () => {
  const t = await setup(SPACES, BINDS);
  const g = await t.issue({ perms: ["read", "send"] });
  const first = (await t.list(g.token)).body.workspaces;
  const home = first.find((w) => w.profile === "hx-home")!;
  t.hub.grantWs.set(g.grant.id, "u_pa", [{ key: home.key, conn: home.pick.conn, ws: home.pick.ws, name: home.name, host: home.pick.host, path: home.pick.path }]);
  const a = (await t.list(g.token)).body.workspaces;
  assert.match(a.find((w) => w.profile === "hx-home")!.login!, new RegExp(`^HXOA_PROFILE=hx-home hxoa --base ${LOCAL} --login hx_conn_t\\d+_`));
  assert.equal(a.find((w) => w.profile === "hx-aioa")!.login, undefined);
});
