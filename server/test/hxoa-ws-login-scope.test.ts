import assert from "node:assert/strict";
import { test } from "node:test";
import { sweepExposed } from "../src/hxoa/logical";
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

test("已暴露的轮换 (#1327): 接入时封存的连接令牌查清单时当场收回, 正连着的也收, 旧的不能再用", async () => {
  const t = await setup(SPACES, BINDS);
  const g = await t.issue({ perms: ["read", "send"] });
  const mine = () => [...t.f.live.keys()];
  const [busy, ...rest] = mine();
  assert.ok(busy && rest.length, "接入时每个绑定各封存一把");
  t.f.online.add(busy);
  await t.list(g.token);
  assert.deepEqual(mine(), [], "不在线的和正连着的都收回");
});

test("唤醒扫已暴露的 (#1327): 没直授的外接令牌名下封存的连接令牌不等再查清单就收回; 有直授的留给清单判; 扫完记标记不重扫", async () => {
  const t = await setup(SPACES, BINDS);
  const exposed = await t.issue({ perms: ["read", "send"] });
  const kept = await t.issue({ perms: ["read", "send"], name: "直授的" });
  const keptToks = t.hub.mappings.linksByGrant(kept.grant.id).map((l) => l.tok);
  t.directAll(kept.grant.id);
  const exposedToks = t.hub.mappings.linksByGrant(exposed.grant.id).map((l) => l.tok);
  assert.ok(exposedToks.length);
  await sweepExposed(t.hub);
  for (const tk of exposedToks) assert.equal(t.f.live.has(tk), false, "没直授的收回");
  for (const tk of keptToks) assert.equal(t.f.live.has(tk), true, "有直授的不在唤醒时动");
  assert.equal(t.hub.mappings.linksByGrant(exposed.grant.id).length, 0);
  const n = t.f.n;
  const again = await t.issue({ perms: ["read", "send"], name: "后来的" });
  const after = t.f.n;
  await sweepExposed(t.hub);
  assert.ok(after > n);
  assert.ok(t.hub.mappings.linksByGrant(again.grant.id).every((l) => t.f.live.has(l.tok)), "扫完记了标记, 之后唤醒不再扫");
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
