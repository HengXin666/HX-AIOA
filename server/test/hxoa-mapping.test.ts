import assert from "node:assert/strict";
import { test } from "node:test";
import { parseMappingSet, parseMappingStatus, type ChatWorkspace, type CtxScope, type MappingRead, type Project } from "@hx-aioa/protocol";
import type { Principal } from "../src/core";
import { CtxService } from "../src/ctx/service";
import { ApiFail } from "../src/http";
import { MAPPING_ROUTES } from "../src/hxoa/mapping-api";
import { agentState, StatusCache } from "../src/hxoa/mapping-status";
import { HxoaHub, hxoaPlugin } from "../src/hxoa/plugin";
import { call, chatCore, memberWho, OWNER_UID, ownerWho } from "./chat-core";
import { hxoaHost } from "./hxoa-aspects";

const env = { TOKEN_SECRET: "s3cret" } as never;
const ADMIN_TOKEN = "hxadm_abcdefgh12345678";
const BASE = "https://h.example";
const WS = "w:team";
const G1 = "1001";
const G2 = "1002";
const G3 = "1003";
const T0 = Date.parse("2026-12-12T01:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();
const secretOf = (tok: string) => `hx_secret_${tok}`;

type Tok = { id: string; label: string; branch: string };
const WS_TOKS: Tok[] = [
  { id: "c3d4", label: "hark", branch: "hxoa/hark-c3d4" },
  { id: "e5e6", label: "codex", branch: "hxoa/codex-e5e6" },
];

/** 假 hxoad: 管理接口只认 ADMIN_TOKEN; 连接令牌调 /v1/hello, 被删了回 401; down 时连不上。 */
function fakeHxoad() {
  const live = new Set(["c3d4", "e5e6", "b9b0"]);
  const f = { down: false, calls: [] as string[], live };
  const lane = (tok: string, ws: string, over: Record<string, unknown> = {}) => ({
    id: `${tok}:impl`, ws, home: false, tok, label: "x", agent: "impl", state: "working",
    plan: { steps: ["协议", "服务端", "界面"], done: 1, at: iso(T0) }, ckpt: { phase: "impl", decision: "协议写完", at: iso(T0) },
    ops: 1, writes: 1, files: [], repos: [], started: iso(T0 - 60_000), last: iso(T0), recent: [], spark: [], ...over,
  });
  const net = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (f.down) throw new TypeError("fetch failed");
    const u = new URL(String(input));
    const method = init?.method ?? "GET";
    const auth = new Headers(init?.headers).get("Authorization") ?? "";
    if (u.pathname === "/v1/hello" && !auth.includes("hxadm_")) return [...live].some((t) => auth === `Bearer ${secretOf(t)}`) ? Response.json({ ok: true }) : Response.json({ ok: false, error: "令牌无效" }, { status: 401 });
    if (auth !== `Bearer ${ADMIN_TOKEN}`) return Response.json({ ok: false, error: "管理令牌无效" }, { status: 401 });
    const k = `${method} ${u.pathname.replace("/v1/admin", "")}`;
    f.calls.push(k);
    const tok = (t: Tok) => ({ id: t.id, label: t.label, online: true, last_seen: "Sat 2026-12-12 9:00 AM (UTC+08:00)", ops: 3, worker: { exists: true, branch: t.branch } });
    if (k === "GET /hello") return Response.json({ ok: true, server: "hxoad/2.14.5", admin: "aioa", public_url: BASE });
    if (k === "GET /state")
      return Response.json({
        ok: true, server: "hxoad/2.14.5", public_url: BASE,
        workspaces: [
          { id: "a1b2", name: "HX-AIOA", path: "/x/HX-AIOA", workers: true, exec: true, git: true, online: 2, tokens: WS_TOKS.filter((t) => live.has(t.id)).map(tok) },
          { id: "f0f1", name: "notes", path: "/x/notes", workers: false, exec: true, git: true, online: 0, tokens: live.has("b9b0") ? [tok({ id: "b9b0", label: "other", branch: "" })] : [] },
        ],
      });
    if (k === "GET /activity") return Response.json({ now: iso(T0), agents: [lane("c3d4", "a1b2"), lane("c3d4", "a1b2", { id: "c3d4:old", state: "quiet", last: iso(T0 - 3_600_000) }), lane("b9b0", "f0f1")] });
    const del = /^DELETE \/tokens\/(\w+)$/.exec(k);
    if (del) return live.delete(del[1]!) ? Response.json({ ok: true }) : Response.json({ ok: false, error: "没有这个令牌" }, { status: 404 });
    return Response.json({ ok: false, error: "not found" }, { status: 404 });
  };
  return { f, net: net as typeof fetch };
}

const proj = (id: string, access: Project["access"]): Project => ({ id, workspace: WS, name: id, access, status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });

// 项目 j:a: u_pa 管理员, u_in 成员; 群 G1 在 j:a 的域 dev 里, G2 在 j:a 未分域; G3 在邀请制 j:b; u_out 什么都看不到
async function setup() {
  const t = chatCore(["u_pa", "u_in", "u_out"]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const { f, net } = fakeHxoad();
  const hub = new HxoaHub(env, t.sql, OWNER_UID, net);
  Object.assign(t.core, { ctx, l2a: hxoaHost(hub, () => t.core) });
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of ["u_pa", "u_in"]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj("j:a", "invite"));
  t.projects.ensureProject(proj("j:b", "invite"));
  t.projects.joinProject("j:a", "u_pa", "admin");
  t.projects.joinProject("j:a", "u_in", "member");
  const dom = t.projects.createDomain({ id: "dev", project: "j:a", name: "开发" });
  t.projects.setPlace({ channel: G1, project: "j:a", domain: dom.id, ord: 0 });
  t.projects.place(G2, "j:a", 1);
  t.projects.place(G3, "j:b", 0);
  for (const g of [G1, G2, G3]) t.chats.patchChat(g, { title: g });
  const conn = (await hub.of("u_pa").add({ name: "本机", base: BASE, token: ADMIN_TOKEN })).id;
  const who = (uid: string): Principal => (uid === "owner" ? ownerWho : memberWho(uid));
  const req = async (uid: string, method: string, path: string, body?: unknown) => {
    try {
      return await call(t.core, MAPPING_ROUTES, who(uid), method, `/api/v1${path}`, body);
    } catch (e) {
      if (e instanceof ApiFail) return { status: e.status, body: { error: e.message } as Record<string, unknown> };
      throw e;
    }
  };
  const key = (k: string) => `/mappings/${encodeURIComponent(k)}`;
  const put = (uid: string, k: string, body: unknown = { conn, ws: "a1b2" }) => req(uid, "PUT", key(k), body);
  const ws = async (uid: string, ch: string) => (await req(uid, "GET", `/chats/${ch}/workspace`)) as { status: number; body: ChatWorkspace & Record<string, unknown> };
  return { ...t, ctx, hub, f, conn, req, key, put, ws, domain: dom.id };
}

test("状态词与 hxoa 本机面板一致: 在跑 → 在做, 计划做完 → 已结束, idle → 等待, 其余与没活动 → 空闲", () => {
  const a = { state: "working", plan: undefined } as never;
  assert.equal(agentState(a), "working");
  assert.equal(agentState({ state: "idle", plan: { steps: ["a"], done: 1, at: "" } } as never), "ended");
  assert.equal(agentState({ state: "idle" } as never), "waiting");
  assert.equal(agentState({ state: "quiet" } as never), "idle");
  assert.equal(agentState(undefined), "idle");
});

test("建映射: 项目管理员用自己的接入; 成员 403, 接入不是自己的 400, 工作区不存在 404, 没开 workers 400, 范围写错 400", async () => {
  const t = await setup();
  assert.equal((await t.put("u_in", "j:a")).status, 403);
  assert.equal((await t.put("u_out", "j:a")).status, 403);
  assert.equal((await t.put("u_pa", "j:a", { conn: "nope", ws: "a1b2" })).status, 400);
  assert.equal((await t.put("u_pa", "j:a", { conn: t.conn, ws: "zzzz" })).status, 404);
  assert.equal((await t.put("u_pa", "j:a", { conn: t.conn, ws: "f0f1" })).status, 400);
  assert.equal((await t.put("u_pa", "w:team")).status, 400);
  const ok = await t.put("u_pa", "j:a");
  assert.equal(ok.status, 200);
  assert.deepEqual((ok.body.mapping as { scope: CtxScope }).scope, { kind: "project", id: "j:a" });
  assert.equal((ok.body.mapping as { owner: string }).owner, "u_pa");
});

test("继承: 群读到项目的映射; 域覆盖项目, 群覆盖域; 删掉后回落; 读范围要看得到它", async () => {
  const t = await setup();
  await t.put("u_pa", "j:a");
  assert.equal((await t.ws("u_in", G1)).body.level, "project");
  assert.equal((await t.put("u_pa", `d:${t.domain}`)).status, 200);
  assert.equal((await t.ws("u_in", G1)).body.level, "domain");
  assert.equal((await t.ws("u_in", G2)).body.level, "project", "G2 不在域里");
  assert.equal((await t.put("u_pa", `r:${G1}`)).status, 200, "项目管理员在项目的群里是群管理员");
  assert.equal((await t.put("u_in", `r:${G2}`)).status, 403, "普通成员不能给群建映射");
  assert.equal((await t.ws("u_in", G1)).body.level, "room");
  const read = (await t.req("u_in", "GET", t.key(`d:${t.domain}`))).body as unknown as MappingRead;
  assert.equal(read.mapping?.scope.kind, "domain");
  assert.equal(read.effective?.level, "domain");
  assert.equal((await t.req("u_in", "DELETE", t.key(`r:${G1}`))).status, 403);
  assert.equal((await t.req("u_pa", "DELETE", t.key(`r:${G1}`))).body.ok, true);
  assert.equal((await t.req("u_pa", "DELETE", t.key(`d:${t.domain}`))).body.ok, true);
  assert.equal((await t.ws("u_in", G1)).body.level, "project");
  assert.equal((await t.req("u_pa", "DELETE", t.key("j:a"))).body.ok, true);
  assert.deepEqual((await t.ws("u_in", G1)).body, { mapping: null });
  assert.equal((await t.ws("u_out", G1)).status, 403, "看不到群的人 403");
  assert.equal((await t.req("u_out", "GET", t.key("j:a"))).status, 403, "非项目成员读映射 403");
  assert.equal((await t.ws("u_in", G3)).status, 403);
});

test("群的工作区状态: 只列映射工作区的令牌, 带计划步数, 检查点, 分支, 在线; 5 秒内不再打 hxoad; hxoad 停了显示离线", async () => {
  const t = await setup();
  await t.put("u_pa", "j:a");
  const before = t.f.calls.length;
  const r = await t.ws("u_in", G1);
  assert.equal(r.status, 200);
  if (!r.body.mapping) assert.fail("应有映射");
  const s = (r.body as Extract<ChatWorkspace, { status: unknown }>).status;
  assert.equal(s.online, true);
  assert.deepEqual(s.agents.map((a) => a.tok), ["c3d4", "e5e6"], "另一个工作区的令牌不列");
  const hark = s.agents[0]!;
  assert.deepEqual([hark.name, hark.state, hark.planStep, hark.planTotal, hark.branch, hark.online, hark.last], ["hark", "working", 1, 3, "hxoa/hark-c3d4", true, T0]);
  assert.equal(hark.ckpt?.decision, "协议写完");
  assert.equal(s.agents[1]!.state, "idle", "没有活动的令牌是空闲");
  assert.equal(s.wsName, "HX-AIOA", "带上工作区名");
  assert.equal(r.body.ownerGone, undefined, "建映射的人还在项目里");
  assert.equal(JSON.stringify(r.body).includes(ADMIN_TOKEN) || JSON.stringify(r.body).includes(BASE), false, "不给令牌与接入地址");
  const used = t.f.calls.length - before;
  await t.ws("u_pa", G2);
  assert.equal(t.f.calls.length - before, used, "5 秒缓存内第二次读不打 hxoad");
  Object.assign(t.hub, { status: new StatusCache(0) });
  t.f.down = true;
  const off = (await t.ws("u_in", G1)).body as Extract<ChatWorkspace, { status: unknown }>;
  assert.deepEqual([off.status.online, off.status.agents.length], [false, 0]);
});

test("吊销: 颁发人或映射主人可调; 删 hxoa 连接令牌后它调 hxoa 得 401, 关联的外接令牌一起没了; hxoad 离线时 pending, 在线后补删", async () => {
  const t = await setup();
  await t.put("u_pa", "j:a");
  Object.assign(t.hub, { status: new StatusCache(0) });
  const { grant } = await t.ctx.store.issue("u_in", { kind: "cloud", name: "Hark", scope: { kind: "project", id: "j:a" }, perms: ["read"], ttlMs: 86_400_000, product: "hark" });
  t.hub.mappings.link({ grant: grant.id, conn: t.conn, tok: "c3d4" }, "u_pa");
  const linked = (await t.ws("u_in", G1)).body.status?.agents;
  assert.deepEqual([linked?.[0]?.grant, linked?.[0]?.product, linked?.[1]?.product], [grant.id, "hark", undefined], "经映射接入的带产品, 界面据此标 Hark");
  const hello = (tok: string) => t.hub.of("u_pa")["net"](`${BASE}/v1/hello`, { headers: { Authorization: `Bearer ${secretOf(tok)}` } });
  assert.equal((await hello("c3d4")).status, 200);
  assert.equal((await t.req("u_out", "DELETE", `/chats/${G1}/workspace/agents/c3d4`)).status, 403);
  assert.equal((await t.req("u_in", "DELETE", `/chats/${G1}/workspace/agents/e5e6`)).status, 403, "不是颁发人也不是映射主人");
  assert.equal((await t.req("u_in", "DELETE", `/chats/${G1}/workspace/agents/a%2Fb`)).status, 400);
  const r = await t.req("u_in", "DELETE", `/chats/${G1}/workspace/agents/c3d4`);
  assert.deepEqual(r.body, { ok: true, pending: false });
  assert.equal((await hello("c3d4")).status, 401, "吊销后该 Agent 下一次 hxoa 调用 401");
  assert.equal(t.ctx.store.grant(grant.id), null, "外接令牌一起删了");
  assert.equal(t.hub.mappings.linkOf(t.conn, "c3d4"), null);
  t.f.down = true;
  assert.deepEqual((await t.req("u_pa", "DELETE", `/chats/${G1}/workspace/agents/e5e6`)).body, { ok: true, pending: true });
  assert.deepEqual(t.hub.mappings.unrevoked(t.conn), ["e5e6"]);
  t.f.down = false;
  const s = (await t.ws("u_in", G1)).body.status;
  assert.deepEqual(s?.agents.map((a) => a.tok), [], "在线后补删, 列表里不再有");
  assert.equal((await hello("e5e6")).status, 401);
  assert.deepEqual(t.hub.mappings.unrevoked(t.conn), []);
});

test("建映射的人退出项目: 映射照用, 回应带 ownerGone; 群管理员仍能删", async () => {
  const t = await setup();
  await t.put("u_pa", "j:a");
  t.projects.joinProject("j:a", "u_in", "admin");
  assert.equal(t.projects.leaveProject("j:a", "u_pa"), true);
  const r = await t.ws("u_in", G1);
  assert.equal(r.body.level, "project");
  assert.equal(r.body.ownerGone, true);
  assert.equal(r.body.status?.online, true, "仍用建映射那个人的接入读状态");
  assert.equal((await t.req("u_in", "DELETE", t.key("j:a"))).body.ok, true);
  assert.deepEqual((await t.ws("u_in", G1)).body, { mapping: null });
});

test("删账号: 先用他的管理令牌收回经映射发出去与待删的连接令牌, 再清映射, 关联与接入", async () => {
  const t = await setup();
  await t.put("u_pa", "j:a");
  t.hub.mappings.link({ grant: "ctx_x", conn: t.conn, tok: "c3d4" }, "u_pa");
  t.hub.mappings.markUnrevoked(t.conn, "e5e6", "u_pa");
  assert.ok((await hxoaPlugin.purge!(t.hub, "u_pa", {} as never)) >= 4, "映射, 关联, 待删, 接入各一行");
  assert.deepEqual([...t.f.live], ["b9b0"], "连接令牌在 hxoad 上删了, 没经映射的不碰");
  assert.deepEqual([t.hub.mappings.linkOf(t.conn, "c3d4"), t.hub.mappings.unrevoked(t.conn), t.hub.of("u_pa").conns()], [null, [], []]);
  assert.deepEqual((await t.ws("u_in", G1)).body, { mapping: null });
});

test("删账号时 hxoad 离线: 收不回也照清, 不挡删账号", async () => {
  const t = await setup();
  await t.put("u_pa", "j:a");
  t.hub.mappings.link({ grant: "ctx_x", conn: t.conn, tok: "c3d4" }, "u_pa");
  t.f.down = true;
  await hxoaPlugin.purge!(t.hub, "u_pa", {} as never);
  assert.equal(t.hub.mappings.linkOf(t.conn, "c3d4"), null);
});

test("协议: PUT 体与带 online 的状态校验", () => {
  assert.deepEqual(parseMappingSet({ conn: "c1", ws: "a1b2", x: 1 }), { binds: [{ conn: "c1", ws: "a1b2" }] }, "旧客户端的 {conn, ws} 当一个绑定");
  assert.deepEqual(parseMappingSet({ binds: [{ conn: "c1", ws: "a1b2", note: " 主仓 ", name: "x" }] }), { binds: [{ conn: "c1", ws: "a1b2", note: "主仓" }] }, "名字由服务端记, 用途去空白");
  assert.equal(parseMappingSet({ binds: [{ conn: "c1", ws: "a", note: "x".repeat(61) }] }), "binds[0].note: 要是不超过 60 字的字符串");
  assert.equal(parseMappingSet({ conn: "", ws: "a1b2" }), "conn: 要是非空字符串");
  assert.equal(parseMappingSet(null), "body: 要是对象");
  const ok = parseMappingStatus({ online: true, checkedAt: 1, agents: [{ tok: "c3d4", name: "hark", state: "working", online: false }] });
  assert.equal(typeof ok === "string" ? ok : ok.agents[0]!.online, false);
  assert.equal(parseMappingStatus({ online: true, checkedAt: 1, agents: [{ tok: "c3d4", name: "hark", state: "working", online: "yes" }] }), "agents[0].online: 要是布尔");
  const named = parseMappingStatus({ online: true, checkedAt: 1, wsName: "HX-AIOA", agents: [] });
  assert.equal(typeof named === "string" ? named : named.wsName, "HX-AIOA");
  assert.equal(parseMappingStatus({ online: true, checkedAt: 1, wsName: "", agents: [] }), "wsName: 要是非空字符串");
  const hark = parseMappingStatus({ online: true, checkedAt: 1, agents: [{ tok: "t1", name: "Hark", state: "idle", product: "hark" }] });
  assert.equal(typeof hark === "string" ? hark : hark.agents[0]?.product, "hark");
  assert.equal(parseMappingStatus({ online: true, checkedAt: 1, agents: [{ tok: "t1", name: "x", state: "idle", product: "nope" }] }), "agents[0].product: 要是已知的产品 id");
});
