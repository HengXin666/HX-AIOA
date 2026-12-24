import assert from "node:assert/strict";
import { test } from "node:test";
import { hxoaAgentWsPath, type CtxGrantIssued, type HxoaAgentWsRead } from "@hx-aioa/protocol";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { GRANT_WS_ROUTES } from "../src/hxoa/grant-ws";
import { ORDER_MOVE, actOrder } from "../src/hxoa/order";
import { renderHxoa } from "../src/hxoa/view";
import { LOCAL, SPACES, VPS, setup } from "./hxoa-logical-setup";

// #749 切片 2: 主人在云 Agent 对话页给这个网关账号的外接令牌直接勾逻辑工作区, 与映射取并集; 取消即收回
const GW = "botark";
const ACC = "acc1";
const KEY_AIOA = "github.com/hengxin666/hx-aioa";
const KEY_HOME = "github.com/hengxin666/hx-home";
const PATH = hxoaAgentWsPath(GW, ACC).replace("/api/v1", "");

/** 主人 (u_pa) 自己接入一个用户触发的云 Agent, 接到网关账号 acc1; 映射只绑本机的 HX-Home。 */
async function owned(workspace = true) {
  const t = await setup(SPACES, [{ host: LOCAL, ws: "a2" }]);
  const mine = await t.req("u_pa", CTX_GRANT_ROUTES, "POST", "/ctx-grants", { kind: "cloud-user", product: "muse", scope: { kind: "room", channel: "1001" }, perms: ["read", "listen", "send"], workspace });
  const own = mine.body as unknown as CtxGrantIssued;
  t.core.ctx.store.update({ ...t.core.ctx.store.grant(own.grant.id)!, target: { gateway: GW, agentId: "bot1", accountId: ACC } });
  const read = async (uid = "u_pa") => (await t.req(uid, GRANT_WS_ROUTES, "GET", PATH)) as { status: number; body: unknown };
  const put = async (keys: string[]) => (await t.req("u_pa", GRANT_WS_ROUTES, "PUT", PATH, { keys })) as { status: number; body: unknown };
  return { ...t, own, read, put };
}

test("浮窗读: 账号全部机器的工作区按远端合并, 经映射的锁住, 引导里列出授权了的", async () => {
  const t = await owned();
  const r = await t.read();
  assert.equal(r.status, 200);
  const b = r.body as HxoaAgentWsRead;
  assert.deepEqual(b.grants.map((g) => g.id), [t.own.grant.id], "只列接到这个账号上的自己的令牌");
  assert.deepEqual(b.order.map((m) => [m.name, m.online]), [["本机", true], ["VPS", true]]);
  const aioa = b.workspaces.find((w) => w.key === KEY_AIOA)!;
  assert.deepEqual(aioa.candidates.map((c) => c.host), ["本机", "VPS"]);
  assert.equal(aioa.pick.host, "本机");
  assert.equal(aioa.on, false);
  assert.equal(b.workspaces.find((w) => w.key === KEY_HOME)!.mapped, true);
  assert.match(b.guide, /HX-Home/);
  assert.doesNotMatch(b.guide, /HX-AIOA/);
  assert.match(b.guide, /hxaioa workspaces/);
  assert.deepEqual(((await t.read("u_in")).body as HxoaAgentWsRead).grants, [], "别人看不到主人的令牌");
});

test("直授与映射取并集; 取消勾选当场收回两台上的连接令牌; 吊销外接令牌清掉直授", async () => {
  const t = await owned();
  const r = await t.put([KEY_AIOA]);
  assert.equal(r.status, 200);
  assert.equal((r.body as HxoaAgentWsRead).workspaces.find((w) => w.key === KEY_AIOA)!.on, true);
  assert.deepEqual((await t.list(t.own.token)).body.workspaces.map((w) => w.profile), ["hx-home", "hx-aioa"]);
  t.f.down.add(LOCAL);
  const b = await t.list(t.own.token);
  assert.equal(b.body.workspaces.find((w) => w.profile === "hx-aioa")!.pick.host, "VPS", "直授的照样按机器顺序回落");
  t.f.down.delete(LOCAL);
  // #1316: 经映射的 HX-Home 只列名称与状态, 接入时封存的那把 (清单解得开, 已暴露) 不在线就收回
  assert.deepEqual([...t.f.live.values()].map((v) => `${v.host}/${v.ws}`).sort(), [`${LOCAL}/a1`, `${VPS}/b1`], "只剩直授的 HX-AIOA 本机与 VPS 各一把");
  assert.equal(b.body.workspaces.find((w) => w.profile === "hx-home")!.login, undefined);
  await t.put([]);
  assert.equal(t.f.live.size, 0, "HX-AIOA 两台上的都收回");
  const c = (await t.list(t.own.token)).body.workspaces;
  assert.deepEqual(c.map((w) => [w.profile, !!w.login]), [["hx-home", false]], "经映射的照样列出, 没有登录");
  await t.put([KEY_AIOA]);
  assert.equal(t.hub.grantWs.rows(t.own.grant.id).length, 1);
  assert.equal((await t.req("u_pa", CTX_GRANT_ROUTES, "DELETE", `/ctx-grants/${t.own.grant.id}`)).status, 200);
  assert.equal(t.hub.grantWs.rows(t.own.grant.id).length, 0);
});

test("接入时没开工作区的令牌: 勾了就给登录; 读不到的键 400; 那台离线时已勾的照样列出并能取消", async () => {
  const t = await owned(false);
  assert.equal((await t.list(t.own.token)).body.granted, false);
  await t.put([KEY_AIOA]);
  const a = await t.list(t.own.token);
  assert.equal(a.body.granted, true);
  assert.match(a.body.workspaces.find((w) => w.profile === "hx-aioa")!.login!, /--login hx_conn_/);
  assert.equal((await t.put(["github.com/x/none"])).status, 400);
  t.f.down.add(LOCAL);
  t.f.down.add(VPS);
  const off = (await t.read()).body as HxoaAgentWsRead;
  const w = off.workspaces.find((x) => x.key === KEY_AIOA)!;
  assert.deepEqual([w.on, w.pick.online], [true, false]);
  assert.equal((await t.put([KEY_AIOA])).status, 200, "离线时保留原快照");
});

test("hxoa 页: 两台以上先出机器顺序一段, 上移即存, 各台按新顺序排; 移不动的 400", async () => {
  const t = await owned();
  const titles = async () => (await renderHxoa(t.hub.of("u_pa"), t.hub.order.rank("u_pa"))).nodes.map((n) => (n.t === "section" ? n.title : n.t));
  assert.deepEqual((await titles()).slice(0, 3), ["机器顺序", "本机", "VPS"]);
  assert.deepEqual(actOrder(t.hub.order, "u_pa", ORDER_MOVE, { conn: t.conn[VPS]!, by: -1 }), { toast: "机器顺序: VPS > 本机" });
  assert.deepEqual((await titles()).slice(0, 3), ["机器顺序", "VPS", "本机"]);
  assert.throws(() => actOrder(t.hub.order, "u_pa", ORDER_MOVE, { conn: t.conn[VPS]!, by: -1 }), /不能再移/);
  assert.equal(actOrder(t.hub.order, "u_pa", "refresh", {}), null, "别的动作交给 hxoa 页");
  assert.equal((await t.list(t.own.token)).body.workspaces.find((w) => w.profile === "hx-home")!.pick.host, "本机", "只在本机的照旧");
});
