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

// #1383: 登录串按映射主人再收紧, 只有直授人本人能看到自己的; 记在别人名下的不给当前这个人
test("别人颁发的外接令牌: 机器主人直授给它也不给登录串, 已封存的当场收回", async () => {
  const t = await setup(SPACES, BINDS);
  const g = await t.issue({}, "u_in");
  t.directAll(g.grant.id);
  const a = (await t.list(g.token, "?prompt=hx-aioa")).body;
  assert.equal(a.workspaces.length, 2);
  for (const w of a.workspaces) {
    assert.equal(w.login, undefined);
    assert.equal(w.prompt, undefined);
  }
  assert.doesNotMatch(JSON.stringify(a), /hx_conn_/, "整个回应里没有连接令牌");
  assert.deepEqual([...t.f.live.keys()], [], "接入时封存的连接令牌收回");
});

test("直授行记在颁发人自己名下但机器是别人的: 不给登录串", async () => {
  const t = await setup(SPACES, BINDS);
  const g = await t.issue({}, "u_in");
  const m = t.hub.mappings.all()[0]!;
  t.hub.grantWs.set(g.grant.id, "u_in", m.binds.map((b) => ({ key: b.key ?? `local:${b.conn}/${b.ws}`, conn: b.conn, ws: b.ws, name: b.name ?? b.ws, host: b.host ?? b.conn, path: b.path ?? "" })));
  const a = (await t.list(g.token)).body;
  assert.ok(a.workspaces.every((w) => w.login === undefined));
  assert.doesNotMatch(JSON.stringify(a), /hx_conn_/);
});

test("直授人本人照常看到自己的登录串", async () => {
  const t = await setup(SPACES, BINDS);
  const g = await t.issue();
  t.directAll(g.grant.id);
  const a = (await t.list(g.token)).body.workspaces;
  assert.equal(a.length, 2);
  for (const w of a) assert.match(w.login!, new RegExp(`^HXOA_PROFILE=${w.profile} hxoa --base ${LOCAL} --login hx_conn_t\\d+_`));
});

test("#20336 机器主人接入时选了工作区并给了派活: 当场记成直授, 清单直接给登录与提示词, 连接令牌不被当暴露收回", async () => {
  const t = await setup(SPACES, BINDS);
  const g = await t.issue({ perms: ["read", "listen", "send", "dispatch"] });
  const toks = t.hub.mappings.linksByGrant(g.grant.id).map((l) => l.tok);
  assert.ok(toks.length);
  const a = (await t.list(g.token, "?prompt=hx-aioa")).body;
  assert.equal(a.granted, true);
  const w = a.workspaces.find((x) => x.profile === "hx-aioa");
  assert.ok(w?.login, "直授了, 给登录");
  assert.doesNotMatch(w?.note ?? "", /没有直授给你/);
  for (const tk of toks) assert.equal(t.f.live.has(tk), true, "接入时建的连接令牌还在");
});

test("#20336 主人手动派活的 Hark 接入 (权限被收窄成 read,send) 选了工作区: 当场直授给登录", async () => {
  const t = await setup(SPACES, BINDS);
  const g = await t.issue({ kind: "cloud-user", product: "hark", perms: ["read", "send"] });
  assert.deepEqual(g.grant.perms, ["read", "send"]);
  const a = (await t.list(g.token, "?prompt=hx-aioa")).body;
  const w = a.workspaces.find((x) => x.profile === "hx-aioa");
  assert.ok(w?.login, "手动派活的会话算干活, 给登录");
});
