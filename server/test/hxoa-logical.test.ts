import assert from "node:assert/strict";
import { test } from "node:test";
import { PATH_CTX_WORKSPACES, type AgentWsList, type CtxGrantIssued, type HxoaOrderRead, type Mapping, type Project } from "@hx-aioa/protocol";
import { workspacesFor } from "../src/ctx/grant-points";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { handleCtx } from "../src/ctx/route";
import { CtxService } from "../src/ctx/service";
import { ApiFail } from "../src/http";
import { MAPPING_ROUTES } from "../src/hxoa/mapping-api";
import { ORDER_ROUTES } from "../src/hxoa/order";
import { HxoaHub } from "../src/hxoa/plugin";
import { BASE as HUB, OWNER_UID, call, chatCore, memberWho } from "./chat-core";
import { hxoaHost } from "./hxoa-aspects";

// #749: 外接令牌列出能用的工作区; 同一仓库在本机与 VPS 上按远端认成一个, 按全局机器顺序与在线挑一台
const env = { TOKEN_SECRET: "s3cret" } as never;
const ADMIN = "hxadm_abcdefgh12345678";
const LOCAL = "https://l.example";
const VPS = "https://v.example";
const WS = "w:team";
const G1 = "1001";
const AIOA = { name: "HX-AIOA", remotes: [{ name: "origin", url: "https://github.com/HengXin666/HX-AIOA.git" }] };

type FakeWs = { id: string; name: string; path: string; remotes?: unknown };
/** 两台假 hxoad (按地址分): down 的连不上; 建连接令牌回一次密钥; withRemotes 为假时模拟老版本不返回 remotes; online 里的令牌在 state 里标在线。 */
function fakeHosts(spaces: Record<string, FakeWs[]>) {
  const live = new Map<string, { host: string; secret: string; ws: string }>();
  const f = { down: new Set<string>(), stateFail: new Set<string>(), online: new Set<string>(), n: 0, live, withRemotes: true, onMint: null as null | (() => Promise<void>) };
  const net = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const u = new URL(String(input));
    const host = u.origin;
    if (f.down.has(host)) throw new TypeError("fetch failed");
    if (new Headers(init?.headers).get("Authorization") !== `Bearer ${ADMIN}`) return Response.json({ ok: false, error: "管理令牌无效" }, { status: 401 });
    const k = `${init?.method ?? "GET"} ${u.pathname.replace("/v1/admin", "")}`;
    if (k === "GET /hello") return Response.json({ ok: true, server: "hxoad/2.28.0", admin: "aioa", public_url: host });
    const ws = (spaces[host] ?? []).map((w) => ({ ...w, ...(f.withRemotes ? {} : { remotes: undefined }), workers: true, exec: true, git: true, online: 0, tokens: [...live].filter(([, v]) => v.host === host && v.ws === w.id).map(([id]) => ({ id, label: "x", online: f.online.has(id), ops: 0 })) }));
    if (k === "GET /state" && f.stateFail.has(host)) return Response.json({ ok: false, error: "忙" }, { status: 500 });
    if (k === "GET /state") return Response.json({ ok: true, server: "hxoad/2.28.0", public_url: host, workspaces: ws });
    const mint = /^POST \/workspaces\/(\w+)\/tokens$/.exec(k);
    if (mint) {
      await f.onMint?.();
      const id = `t${++f.n}`;
      const secret = `hx_conn_${id}_0123456789`;
      live.set(id, { host, secret, ws: mint[1]! });
      return Response.json({ ok: true, token: { id, label: "x", secret }, prompt: `hxoa --base ${host} --login ${secret}` });
    }
    const pr = /^GET \/tokens\/(\w+)\/prompt$/.exec(k);
    if (pr) return Response.json({ ok: true, prompt: `在容器副本里干活\nhxoa --base ${host} --login ${live.get(pr[1]!)?.secret}` });
    const del = /^DELETE \/tokens\/(\w+)$/.exec(k);
    if (del) return live.delete(del[1]!) ? Response.json({ ok: true }) : Response.json({ ok: false, error: "没有这个令牌" }, { status: 404 });
    return Response.json({ ok: false, error: "not found" }, { status: 404 });
  };
  return { f, net: net as typeof fetch };
}

const proj = (id: string): Project => ({ id, workspace: WS, name: id, access: "invite", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });

async function setup(spaces: Record<string, FakeWs[]>, binds: { host: string; ws: string }[]) {
  const t = chatCore(["u_pa", "u_in"]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const { f, net } = fakeHosts(spaces);
  const hub = new HxoaHub(env, t.sql, OWNER_UID, net);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, l2a: hxoaHost(hub, () => t.core) });
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of ["u_pa", "u_in"]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj("j:a"));
  t.projects.joinProject("j:a", "u_pa", "admin");
  t.projects.joinProject("j:a", "u_in", "member");
  t.projects.place(G1, "j:a", 0);
  const conn: Record<string, string> = {};
  for (const [name, base] of [["本机", LOCAL], ["VPS", VPS]] as const) conn[base] = (await hub.of("u_pa").add({ name, base, token: ADMIN })).id;
  const req = (uid: string, routes: typeof CTX_GRANT_ROUTES, method: string, path: string, body?: unknown) =>
    call(t.core, routes, memberWho(uid), method, `/api/v1${path}`, body).catch((e: unknown) => {
      if (e instanceof ApiFail) return { status: e.status, etag: null, body: { error: e.message } as Record<string, unknown> };
      throw e;
    });
  const bind = async (list: { host: string; ws: string }[]) => assert.equal((await req("u_pa", MAPPING_ROUTES, "PUT", "/mappings/j%3Aa", { binds: list.map((b) => ({ conn: conn[b.host], ws: b.ws })) })).status, 200);
  await bind(binds);
  const issue = async (body: Record<string, unknown> = {}) => (await req("u_in", CTX_GRANT_ROUTES, "POST", "/ctx-grants", { kind: "cloud-user", product: "muse", scope: { kind: "room", channel: G1 }, perms: ["read", "listen", "send"], workspace: true, ...body })).body as unknown as CtxGrantIssued;
  const list = async (token: string, q = "") => {
    const url = new URL(HUB + PATH_CTX_WORKSPACES + q);
    const res = await handleCtx(t.core, new Request(url, { headers: { Authorization: `Bearer ${token}` } }), url);
    return { status: res.status, body: (await res.json()) as AgentWsList };
  };
  return { ...t, hub, f, conn, req, bind, issue, list };
}

const SPACES = {
  [LOCAL]: [
    { id: "a1", path: "/home/hx/HX-AIOA", ...AIOA },
    { id: "a2", name: "HX-Home", path: "/home/hx/HX-Home", remotes: ["git@github.com:HengXin666/HX-Home.git"] },
  ],
  [VPS]: [
    { id: "b1", name: "aioa", path: "/root/ws/HX-AIOA", remotes: { origin: "git@github.com:hengxin666/hx-aioa.git" } },
    { id: "b9", name: "别的仓", path: "/root/ws/other", remotes: ["https://github.com/x/other"] },
  ],
};
const BINDS = [
  { host: LOCAL, ws: "a1" },
  { host: LOCAL, ws: "a2" },
];

test("同一远端两台都在线选本机; 本机离线回落 VPS 并在那台建令牌; 本机回来切回, 不重复建", async () => {
  const t = await setup(SPACES, BINDS);
  const g = await t.issue();
  const minted = t.f.n;
  const a = await t.list(g.token);
  assert.equal(a.status, 200);
  assert.equal(a.body.granted, true);
  assert.deepEqual(a.body.order, ["本机", "VPS"]);
  assert.deepEqual(a.body.workspaces.map((w) => [w.profile, w.pick.host, w.candidates.map((c) => c.host)]), [["hx-aioa", "本机", ["本机", "VPS"]], ["hx-home", "本机", ["本机"]]]);
  assert.match(a.body.workspaces[0]!.login!, new RegExp(`^HXOA_PROFILE=hx-aioa hxoa --base ${LOCAL} --login hx_conn_t\\d+`));
  assert.equal(a.body.workspaces.some((w) => w.name === "别的仓"), false, "没绑的仓库不给");
  assert.equal(t.f.n, minted, "本机两把颁发时就有, 不再建");

  t.f.down.add(LOCAL);
  const b = await t.list(g.token);
  const aioa = b.body.workspaces[0]!;
  assert.equal(aioa.pick.host, "VPS");
  assert.equal(aioa.pick.online, true);
  assert.match(aioa.login!, new RegExp(`--base ${VPS} --login hx_conn_t${minted + 1}_`));
  assert.equal(b.body.workspaces[1]!.pick.online, false, "HX-Home 只在本机, 标离线");
  assert.ok(b.body.workspaces[1]!.note);

  t.f.down.delete(LOCAL);
  assert.equal((await t.list(g.token)).body.workspaces[0]!.pick.host, "本机");
  t.f.down.add(LOCAL);
  await t.list(g.token);
  assert.equal(t.f.n, minted + 1, "VPS 那把复用");
});

test("全局机器顺序: 改成 VPS 优先后两台都在线也选 VPS; 不是自己的接入 400", async () => {
  const t = await setup(SPACES, BINDS);
  const g = await t.issue();
  const r = await t.req("u_pa", ORDER_ROUTES, "PUT", "/hxoa/order", { conns: [t.conn[VPS]] });
  assert.equal(r.status, 200);
  assert.deepEqual((r.body as unknown as HxoaOrderRead).machines.map((m) => m.name), ["VPS", "本机"]);
  assert.equal((await t.list(g.token)).body.workspaces[0]!.pick.host, "VPS");
  assert.equal((await t.req("u_in", ORDER_ROUTES, "PUT", "/hxoa/order", { conns: [t.conn[VPS]] })).status, 400);
  assert.deepEqual(((await t.req("u_pa", ORDER_ROUTES, "GET", "/hxoa/order")).body as unknown as HxoaOrderRead).conns, [t.conn[VPS], t.conn[LOCAL]]);
});

test("撤绑定: 再查就没有, 两台上的连接令牌都收回; 加回来又出现; 吊销外接令牌全部收回", async () => {
  const t = await setup(SPACES, BINDS);
  const g = await t.issue();
  await t.req("u_pa", ORDER_ROUTES, "PUT", "/hxoa/order", { conns: [t.conn[VPS]] });
  await t.list(g.token);
  assert.equal(t.f.live.size, 3, "本机两把 + VPS 一把");
  await t.bind([{ host: LOCAL, ws: "a2" }]);
  const a = await t.list(g.token);
  assert.deepEqual(a.body.workspaces.map((w) => w.profile), ["hx-home"]);
  assert.deepEqual([...t.f.live.values()].map((v) => v.host), [LOCAL], "只剩 HX-Home 那把");
  await t.bind(BINDS);
  assert.deepEqual((await t.list(g.token)).body.workspaces.map((w) => w.profile), ["hx-aioa", "hx-home"]);
  assert.equal((await t.req("u_in", CTX_GRANT_ROUTES, "DELETE", `/ctx-grants/${g.grant.id}`)).status, 200);
  assert.equal(t.f.live.size, 0);
});

test("老 hxoad 不给 remotes: 每个工作区自成一组, 不跨机器合并", async () => {
  const t = await setup(SPACES, BINDS);
  t.f.withRemotes = false;
  const g = await t.issue();
  const a = await t.list(g.token);
  assert.deepEqual(a.body.workspaces.map((w) => w.candidates.length), [1, 1]);
  assert.ok(a.body.workspaces.every((w) => w.key.startsWith("local:")));
});

test("--prompt: 只给点名那项 hxoad 的提示词, 前面带 HXOA_PROFILE; 没接工作区的令牌只列不给登录; 没 read 403", async () => {
  const t = await setup(SPACES, BINDS);
  const g = await t.issue();
  const a = await t.list(g.token, "?prompt=hx-home");
  assert.equal(a.body.workspaces[0]!.prompt, undefined);
  assert.match(a.body.workspaces[1]!.prompt!, /^这个工作区用 `HXOA_PROFILE=hx-home`[^]*在容器副本里干活\nhxoa --base https:\/\/l\.example --login hx_conn_/);
  const plain = await t.issue({ name: "只读", workspace: false, perms: ["read"] });
  const b = await t.list(plain.token);
  assert.equal(b.body.granted, false);
  assert.equal(b.body.workspaces.length, 2);
  assert.ok(b.body.workspaces.every((w) => !w.login));
  const send = await t.issue({ name: "只发", workspace: false, perms: ["send"] });
  assert.equal((await t.list(send.token)).status, 403);
});

test("关联里有一把没封存的连接令牌 (转发时补发, 明文只给了那一次), 它不在线: 换一把能给登录的, 旧的收回", async () => {
  const t = await setup(SPACES, BINDS);
  const g = await t.issue();
  const old = t.hub.mappings.linksByGrant(g.grant.id).find((l) => l.ws === "a2")!;
  t.hub.mappings.link({ grant: g.grant.id, conn: old.conn, tok: old.tok, ws: old.ws, base: old.base, sealed: "" }, old.owner);
  const a = await t.list(g.token);
  assert.match(a.body.workspaces[1]!.login!, /--login hx_conn_t\d+_/);
  assert.equal(t.f.live.has(old.tok), false);
  assert.equal(t.hub.mappings.linksByGrant(g.grant.id).filter((l) => l.ws === "a2").length, 1);
});

const vpsTok = (t: { f: { live: Map<string, { host: string }> } }) => [...t.f.live].filter(([, v]) => v.host === VPS).map(([id]) => id);

test("冷启动 (没查过列表) 时本机离线: 按存下的远端键回落 VPS 并给登录, 再查不收回 VPS 那把", async () => {
  const t = await setup(SPACES, BINDS);
  const g = await t.issue();
  t.f.down.add(LOCAL);
  const a = await t.list(g.token);
  assert.equal(a.body.workspaces[0]!.pick.host, "VPS");
  assert.match(a.body.workspaces[0]!.login!, new RegExp(`--base ${VPS} --login hx_conn_`));
  const tok = vpsTok(t);
  assert.equal(tok.length, 1);
  await t.list(g.token);
  assert.deepEqual(vpsTok(t), tok, "VPS 那把还在");
});

test("VPS 读状态失败 (超时或报错): 它上面的关联保留, Agent 正在用的令牌不收回", async () => {
  const t = await setup(SPACES, BINDS);
  const g = await t.issue();
  t.f.down.add(LOCAL);
  await t.list(g.token);
  const tok = vpsTok(t);
  t.f.stateFail.add(VPS);
  const b = await t.list(g.token);
  assert.equal(b.body.granted, true);
  assert.deepEqual(vpsTok(t), tok, "读不到状态不算撤权限");
  assert.ok(t.hub.mappings.linksByGrant(g.grant.id).some((l) => l.tok === tok[0]));
  t.f.stateFail.delete(VPS);
  const c = await t.list(g.token);
  assert.match(c.body.workspaces[0]!.login!, new RegExp(`--login hx_conn_${tok[0]}_`), "回来后复用, 不重建");
});

test("远端地址带凭据: 接口里只有去掉 userinfo 的地址", async () => {
  const leak = "https://x:ghp_leak123@github.com/HengXin666/HX-AIOA.git";
  const t = await setup({ ...SPACES, [LOCAL]: [{ id: "a1", name: "HX-AIOA", path: "/home/hx/HX-AIOA", remotes: [leak] }, SPACES[LOCAL][1]!] }, BINDS);
  const g = await t.issue();
  const a = await t.list(g.token);
  assert.equal(JSON.stringify(a.body).includes("ghp_leak123"), false);
  assert.equal(a.body.workspaces[0]!.remote, "https://github.com/HengXin666/HX-AIOA.git");
  assert.deepEqual(a.body.workspaces[0]!.candidates.map((c) => c.host), ["本机", "VPS"], "照样和 VPS 合成一项");
});

test("建令牌时外接令牌正好被吊销: 新建的那把收回, 不留孤儿关联", async () => {
  const t = await setup(SPACES, BINDS);
  const g = await t.issue();
  t.f.down.add(LOCAL);
  t.f.onMint = async () => {
    t.f.onMint = null;
    assert.equal((await t.req("u_in", CTX_GRANT_ROUTES, "DELETE", `/ctx-grants/${g.grant.id}`)).status, 200);
  };
  await t.list(g.token).catch(() => null);
  assert.deepEqual(vpsTok(t), []);
  assert.deepEqual(t.hub.mappings.linksByGrant(g.grant.id), []);
});

test("封存的密钥解不开: 不悄悄换一把, 旧令牌留着, 这一项说明原因", async () => {
  const t = await setup(SPACES, BINDS);
  const g = await t.issue();
  const minted = t.f.n;
  const old = t.hub.mappings.linksByGrant(g.grant.id).find((l) => l.ws === "a2")!;
  t.hub.mappings.link({ ...old, sealed: "broken" }, old.owner);
  const a = await t.list(g.token);
  assert.equal(a.body.workspaces[1]!.login, undefined);
  assert.ok(a.body.workspaces[1]!.note);
  assert.equal(t.f.n, minted);
  assert.equal(t.f.live.has(old.tok), true);
});

test("列表的机器顺序只列候选里出现过的机器", async () => {
  const t = await setup({ [LOCAL]: SPACES[LOCAL], [VPS]: [SPACES[VPS][1]!] }, BINDS);
  const g = await t.issue();
  assert.deepEqual((await t.list(g.token)).body.order, ["本机"]);
});

const VPS_ONLY = { [LOCAL]: [SPACES[LOCAL][1]!], [VPS]: [SPACES[VPS][1]!] };

test("映射换绑到另一台的另一仓库, 那台离线或建令牌失败: 旧令牌不收光, 仍有工作区权限; 那台上线后给登录, 再收旧的", async () => {
  const t = await setup(VPS_ONLY, [{ host: VPS, ws: "b9" }]);
  const g = await t.issue();
  const old = vpsTok(t);
  assert.equal(old.length, 1);
  await t.bind([{ host: LOCAL, ws: "a2" }]);
  t.f.down.add(LOCAL);
  const a = await t.list(g.token);
  assert.equal(a.body.granted, true);
  assert.equal(a.body.workspaces[0]!.login, undefined);
  assert.deepEqual(vpsTok(t), old, "一把登录都没建出来, 不收最后一把");
  t.f.down.delete(LOCAL);
  t.f.onMint = async () => {
    throw new TypeError("fetch failed");
  };
  const b = await t.list(g.token);
  assert.equal(b.body.granted, true);
  assert.deepEqual(vpsTok(t), old, "建令牌失败也不收");
  t.f.onMint = null;
  const c = await t.list(g.token);
  assert.equal(c.body.granted, true);
  assert.match(c.body.workspaces[0]!.login!, new RegExp(`^HXOA_PROFILE=hx-home hxoa --base ${LOCAL} --login hx_conn_`));
  assert.deepEqual(vpsTok(t), [], "新登录给出后旧的收回");
});

test("工作区权限看授权上的标记: 关联被删空后照样给登录; 老授权没标记但有关联的补上标记", async () => {
  const t = await setup(SPACES, BINDS);
  const g = await t.issue();
  assert.equal(t.core.ctx.store.grant(g.grant.id)?.workspace, true);
  for (const l of t.hub.mappings.linksByGrant(g.grant.id)) t.hub.mappings.dropLink(l.grant, l.conn, l.tok);
  const a = await t.list(g.token);
  assert.equal(a.body.granted, true);
  assert.ok(a.body.workspaces.every((w) => w.login));
  const legacy = await t.issue({ name: "老的" });
  const { workspace: _, ...bare } = t.core.ctx.store.grant(legacy.grant.id)!;
  t.core.ctx.store.update(bare);
  assert.equal((await t.list(legacy.token)).body.granted, true);
  assert.equal(t.core.ctx.store.grant(legacy.grant.id)?.workspace, true);
});

test("没封存的旧令牌正在用 (在线): 不换新的, 不收回, 这一项说明原因", async () => {
  const t = await setup(SPACES, BINDS);
  const g = await t.issue();
  const minted = t.f.n;
  const old = t.hub.mappings.linksByGrant(g.grant.id).find((l) => l.ws === "a2")!;
  t.hub.mappings.link({ grant: g.grant.id, conn: old.conn, tok: old.tok, ws: old.ws, base: old.base, sealed: "" }, old.owner);
  t.f.online.add(old.tok);
  const a = await t.list(g.token);
  assert.equal(a.body.workspaces[1]!.login, undefined);
  assert.ok(a.body.workspaces[1]!.note);
  assert.equal(t.f.n, minted);
  assert.equal(t.f.live.has(old.tok), true);
});

test("本 PR 之前建的映射绑定上没有远端键, 第一次查时本机就离线: 按同名仓库认出 VPS 那份并回落", async () => {
  const t = await setup(SPACES, BINDS);
  const g = await t.issue();
  for (const r of t.sql.exec<{ skey: string; body: string }>("SELECT skey, body FROM hxoa_mapping").toArray()) {
    const m = JSON.parse(r.body) as Mapping;
    t.sql.exec("UPDATE hxoa_mapping SET body = ? WHERE skey = ?", JSON.stringify({ ...m, binds: m.binds.map(({ key: _, ...b }) => b) }), r.skey);
  }
  t.f.down.add(LOCAL);
  const a = await t.list(g.token);
  assert.equal(a.body.workspaces[0]!.pick.host, "VPS");
  assert.match(a.body.workspaces[0]!.login!, new RegExp(`--base ${VPS} --login hx_conn_`));
  assert.equal(a.body.workspaces[1]!.pick.online, false, "HX-Home 在 VPS 上没有同名的, 照旧标离线");
});

test("HXOA_PROFILE 接入说明与列表同一规则: 单个工作区也给, 名字一致", async () => {
  for (const binds of [BINDS, [{ host: LOCAL, ws: "a1" }], [{ host: LOCAL, ws: "a1" }, { host: VPS, ws: "b1" }]]) {
    const t = await setup(SPACES, binds);
    const g = await t.issue();
    const names = (await t.list(g.token)).body.workspaces.map((w) => w.profile);
    const text = await workspacesFor(t.core, { grant: g.grant });
    const said = [...new Set([...text.matchAll(/HXOA_PROFILE=([\w-]+)/g)].map((m) => m[1]))];
    assert.deepEqual(said, names, text);
  }
});
