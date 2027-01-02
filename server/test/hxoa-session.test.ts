import assert from "node:assert/strict";
import { replyArchive } from "../src/ctx/grant-points";
import { test } from "node:test";
import { AGENT_INIT_VERSION, CLOUD_AGENT_PLUGIN, agentAdapterOf, HXOA_PLUGIN, MANUAL_PASTE_LINE, type AgentSessionRead, type AgentSessionReset, type ChatWorkspace, type CtxGrant, type CtxGrantIssued, type Project } from "@hx-aioa/protocol";
import { setupGuide } from "../src/agent-setup-page";
import { CloudAgentHub } from "../src/cloud-agent/plugin";
import { SESSION_SEND_ASPECTS } from "../src/cloud-agent/session-send";
import { ERR_CTX_NO_SESSION } from "../src/ctx/constants";
import { dispatchSession } from "../src/ctx/grant-points";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { CtxService } from "../src/ctx/service";
import { ApiFail } from "../src/http";
import { MAPPING_ROUTES } from "../src/hxoa/mapping-api";
import { HxoaHub } from "../src/hxoa/plugin";
import { OWNER_UID, call, chatCore, memberWho } from "./chat-core";
import { HXOA_ASPECTS, aspectHost } from "./hxoa-aspects";

// #612 P12: 云 Agent 会话第一次发初始化提示, 之后复用同一个对话, 版本升级补增量, 重置新开对话且旧对话一律保留
const env = { TOKEN_SECRET: "s3cret" } as never;
const ADMIN = "hxadm_abcdefgh12345678";
const HXOA = "https://h.example";
const CLOUD = "https://cloud.example";
const CLOUD_TOKEN = "cloud_token_1";
const AIOA = "https://aioa.test";
const WS = "w:team";
const G1 = "1001";
const WS_ID = "a1b2";
const WS2 = "c3d4";
const BOT = "bot1";
const ACCOUNT = "a1";
const INIT_MARK = "以后我要你做的事都发在这个对话里";

/** 假 hxoad: 建连接令牌, state 列出还在的令牌, 删令牌。 */
function fakeHxoad() {
  const live = new Map<string, string>();
  let n = 0;
  const net = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const u = new URL(String(input));
    if (new Headers(init?.headers).get("Authorization") !== `Bearer ${ADMIN}`) return Response.json({ ok: false, error: "管理令牌无效" }, { status: 401 });
    const k = `${init?.method ?? "GET"} ${u.pathname.replace("/v1/admin", "")}`;
    if (k === "GET /hello") return Response.json({ ok: true, server: "hxoad/2.15.0", admin: "aioa", public_url: HXOA });
    if (k === "GET /state") {
      const tokens = [...live.entries()].map(([id, label]) => ({ id, label, online: true, last_seen: "", ops: 0, worker: { exists: true, branch: `hxoa/${label}-${id}` } }));
      return Response.json({ ok: true, server: "hxoad/2.15.0", public_url: HXOA, workspaces: [{ id: WS_ID, name: "HX-AIOA", path: "/x", workers: true, exec: true, git: true, online: 0, tokens }, { id: WS2, name: "HX-Home", path: "/h", workers: true, exec: true, git: true, online: 0, tokens: [] }] });
    }
    if (k === "GET /activity") return Response.json({ now: new Date(0).toISOString(), agents: [] });
    if (k === `POST /workspaces/${WS_ID}/tokens` || k === `POST /workspaces/${WS2}/tokens`) {
      const id = `c${(++n).toString(16)}`;
      const label = (JSON.parse(String(init?.body)) as { label: string }).label;
      live.set(id, label);
      return Response.json({ ok: true, token: { id, label, secret: `hx_conn_${id}_0123456789` }, prompt: "" });
    }
    const del = /^DELETE \/tokens\/(\w+)$/.exec(k);
    if (del) return live.delete(del[1]!) ? Response.json({ ok: true }) : Response.json({ ok: false, error: "没有" }, { status: 404 });
    return Response.json({ ok: false, error: "not found" }, { status: 404 });
  };
  return net as typeof fetch;
}

/** 假网关: 每个对话一串收到的消息; 发给 Agent 落到它当前的对话; 记下每次调用 (看有没有删或归档)。 */
function fakeGateway() {
  const convs = new Map<string, string[]>([["p0", []]]);
  const calls: string[] = [];
  const g = { convs, calls, down: false, sendDown: false };
  let n = 0;
  const net = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (g.down) throw new TypeError("fetch failed");
    const u = new URL(String(input));
    const method = init?.method ?? "GET";
    const path = u.pathname.replace("/api/v1", "");
    if (g.sendDown && method === "POST") throw new TypeError("fetch failed");
    calls.push(`${method} ${path}`);
    if (path === "/health") return Response.json({ ok: true, version: "1.0.0" });
    if (new Headers(init?.headers).get("Authorization") !== `Bearer ${CLOUD_TOKEN}`) return Response.json({ ok: false, error: { message: "令牌无效" } }, { status: 401 });
    if (method === "GET" && path === "/workspace") return Response.json({ ok: true, workspace: { groups: [], bots: [{ id: BOT, name: "Hark", activeAccountId: ACCOUNT }], accounts: {} } });
    const text = () => (JSON.parse(String(init?.body)) as { text: string }).text;
    if (method === "POST" && path === `/bots/${BOT}/messages`) {
      convs.get("p0")!.push(text());
      return Response.json({ ok: true, messageId: `m${++n}`, accountId: ACCOUNT, projectId: "p0" });
    }
    if (method === "POST" && path === `/accounts/${ACCOUNT}/projects`) {
      const id = `p${convs.size}`;
      convs.set(id, []);
      return Response.json({ ok: true, project: { id, kind: "project", title: (JSON.parse(String(init?.body)) as { title?: string }).title } });
    }
    const m = new RegExp(`^/accounts/${ACCOUNT}/projects/(\\w+)/messages$`).exec(path);
    if (method === "POST" && m && convs.has(m[1]!)) {
      convs.get(m[1]!)!.push(text());
      return Response.json({ ok: true, messageId: `m${++n}` });
    }
    return Response.json({ ok: false, error: { message: "not found" } }, { status: 404 });
  };
  return { g, net: net as typeof fetch };
}

const proj = (id: string): Project => ({ id, workspace: WS, name: id, access: "invite", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });
type Res = { status: number; body: Record<string, unknown> };

// 项目 j:a: u_pa 管理员 (建映射), u_in 成员 (接入云 Agent, 接了网关), u_x 普通成员; 群 G1 继承项目映射
async function setup() {
  const t = chatCore(["u_pa", "u_in", "u_x"]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const hub = new HxoaHub(env, t.sql, OWNER_UID, fakeHxoad());
  const { g, net } = fakeGateway();
  const cloud = new CloudAgentHub(env, t.sql, { gateway: "cg_gateway", sent: "cg_sent", delivery: "cg_delivery" }, net, OWNER_UID);
  const host = aspectHost(() => t.core, [
    { id: HXOA_PLUGIN, svc: hub, aspects: HXOA_ASPECTS },
    { id: CLOUD_AGENT_PLUGIN, svc: cloud, aspects: SESSION_SEND_ASPECTS },
  ]);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, l2a: host });
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of ["u_pa", "u_in", "u_x"]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj("j:a"));
  t.projects.joinProject("j:a", "u_pa", "admin");
  t.projects.joinProject("j:a", "u_in", "member");
  t.projects.joinProject("j:a", "u_x", "member");
  t.projects.place(G1, "j:a", 0);
  t.chats.patchChat(G1, { title: "后端" });
  const conn = (await hub.of("u_pa").add({ name: "本机", base: HXOA, token: ADMIN })).id;
  const gw = (await cloud.of("u_in").add({ name: "我的网关", base: CLOUD, token: CLOUD_TOKEN })).id;
  const req = (uid: string, routes: typeof MAPPING_ROUTES, method: string, path: string, body?: unknown): Promise<Res> =>
    call(t.core, routes, memberWho(uid), method, `/api/v1${path}`, body).catch((e: unknown) => {
      if (e instanceof ApiFail) return { status: e.status, body: { error: e.message } };
      throw e;
    });
  assert.equal((await req("u_pa", MAPPING_ROUTES, "PUT", "/mappings/j%3Aa", { conn, ws: WS_ID })).status, 200);
  const issue = async (body: Record<string, unknown> = {}) => {
    const r = await req("u_in", CTX_GRANT_ROUTES, "POST", "/ctx-grants", { kind: "cloud-user", product: "muse", scope: { kind: "room", channel: G1 }, perms: ["read", "listen", "send"], workspace: true, ...body });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body as unknown as CtxGrantIssued;
  };
  const send = (grant: CtxGrant, text: string, more: Partial<Parameters<typeof dispatchSession>[1]> = {}) => dispatchSession(t.core, { grant, by: "u_in", text, base: AIOA, ...more });
  const agentPath = (tok: string) => `/chats/${G1}/workspace/agents/${tok}`;
  const fail = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => (e instanceof ApiFail ? e.status : e));
  return { ...t, hub, cloud, g, gw, conn, req, issue, send, agentPath, fail, target: { gateway: gw, agentId: BOT } };
}

test("网关: 第一次发初始化并记下对话, 第二次同一对话不带初始化, 版本升级只补增量", async () => {
  const t = await setup();
  const { grant } = await t.issue();
  const first = await t.send(grant, "做 #1", { target: t.target });
  assert.equal(first.step, "init");
  assert.deepEqual([first.session.gen, first.session.accountId, first.session.projectId, first.session.initVersion], [1, ACCOUNT, "p0", AGENT_INIT_VERSION]);
  const [msg1] = t.g.convs.get("p0")!;
  assert.match(msg1!, new RegExp(INIT_MARK));
  assert.match(msg1!, /做 #1$/);
  assert.match(msg1!, /hxoa ckpt/, "初始化里讲了怎么回报");
  assert.match(msg1!, /- 工作区, 按任务自己挑:\n  - HX-AIOA · 本机 · \/x/, "初始化里列了工作区");
  assert.match(msg1!, /与 Hark 交流[\s\S]*被拒|拒绝了就立刻停/, "非 Hark 的初始化带与 Hark 交流的指南 (#899)");
  // #972: 能读群的初始化带知识库与引用规矩: 先查, 一句结论带引用, 没命中直说, 越权引用不带内容
  assert.match(msg1!, /hxaioa ctx kb "<问句>"/, "初始化教它查知识库 (#972)");
  assert.match(msg1!, /\[kb:topic:7049\]/, "初始化给引用写法的例子");
  assert.match(msg1!, /没命中: 直说没查到, 不编出处/, "没命中不引用, 不编");
  assert.match(msg1!, /另有 N 条引用不可见", 不带内容/, "越权引用不带内容");
  assert.doesNotMatch(msg1!, /hxc_|hx_conn_/, "初始化提示不带任何令牌");

  const second = await t.send(grant, "做 #2");
  assert.equal(second.step, "reuse");
  assert.deepEqual(t.g.convs.get("p0")!.slice(1), ["做 #2"], "同一对话, 只有活本身");
  assert.ok(t.g.calls.includes(`POST /accounts/${ACCOUNT}/projects/p0/messages`), "按账号与对话发");
  assert.equal(t.g.calls.filter((c) => c === `POST /bots/${BOT}/messages`).length, 1, "只有第一次发给 Agent 当前对话");

  const next = AGENT_INIT_VERSION + 1;
  const bumped = await t.send(grant, "做 #3", { version: next });
  assert.equal(bumped.step, "delta");
  const last = t.g.convs.get("p0")!.at(-1)!;
  assert.match(last, new RegExp(`从第 ${AGENT_INIT_VERSION} 版更新到第 ${next} 版`));
  assert.match(last, /与 Hark 交流 \(第 3 版, 第 10 版改写\)/, "增量说明给非 Hark 补发指南");
  assert.doesNotMatch(last, /第 [2-9] 版\)/, "第 9 版起的会话不再重补第 2 到 9 版那几条 (#2403)");
  assert.doesNotMatch(last, new RegExp(INIT_MARK), "不重发整段");
  assert.match(last, /做 #3$/);
  assert.equal((await t.send(grant, "做 #4", { version: next })).step, "reuse");
  assert.equal(t.g.convs.size, 1, "没有新开对话");
});

test("重置: 新开对话只收到初始化, gen + 1; 旧对话与旧记录原样, 网关上没有删或归档; 之后派活只到最新一轮", async () => {
  const t = await setup();
  const b = await t.issue();
  await t.send(b.grant, "做 #1", { target: t.target });
  await t.send(b.grant, "做 #2");
  const oldRow = t.hub.mappings.session(b.grant.id);
  const oldConv = [...t.g.convs.get("p0")!];

  const r = await t.req("u_in", MAPPING_ROUTES, "POST", `${t.agentPath(b.workspace!.tok)}/reset`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const out = r.body as unknown as AgentSessionReset;
  assert.deepEqual([out.session.gen, out.session.projectId, out.manual], [2, "p1", undefined]);
  assert.ok(out.session.resetAt && out.session.initAt);
  assert.equal(t.g.convs.get("p1")!.length, 1);
  assert.match(t.g.convs.get("p1")![0]!, new RegExp(INIT_MARK));
  assert.deepEqual(t.g.convs.get("p0"), oldConv, "旧对话没收到任何东西");
  assert.deepEqual(t.hub.mappings.sessions(b.grant.id)[1], oldRow, "旧记录不变");
  assert.deepEqual(t.g.calls.filter((c) => /^(DELETE|PATCH)|archive/.test(c)), [], "从不删或归档");

  const after = await t.send(b.grant, "做 #3");
  assert.deepEqual([after.step, after.session.gen], ["reuse", 2]);
  assert.deepEqual(t.g.convs.get("p1")!.slice(1), ["做 #3"]);
  assert.deepEqual(t.g.convs.get("p0"), oldConv, "旧对话一直不动");

  // 派活时选 "新任务, 重置会话": 新对话收到初始化与活拼成的一条
  const fresh = await t.send(b.grant, "做 #4", { mode: "reset" });
  assert.deepEqual([fresh.step, fresh.session.gen, fresh.session.projectId], ["init", 3, "p2"]);
  assert.equal(t.g.convs.get("p2")!.length, 1);
  assert.match(t.g.convs.get("p2")![0]!, new RegExp(`${INIT_MARK}[\\s\\S]*做 #4$`));

  const read = (await t.req("u_x", MAPPING_ROUTES, "GET", `${t.agentPath(b.workspace!.tok)}/session`)).body as unknown as AgentSessionRead;
  assert.deepEqual([read.state, read.gen, read.history.length, read.history.map((s) => s.projectId)], ["ready", 3, 3, ["p2", "p1", "p0"]]);
  const ws = (await t.req("u_x", MAPPING_ROUTES, "GET", `/chats/${G1}/workspace`)).body as unknown as Extract<ChatWorkspace, { status: unknown }>;
  assert.deepEqual(ws.status.agents.map((a) => [a.session, a.gen]), [["ready", 3]]);
});

test("Hark (手动): 不发网关, 给三种说法; 初始化只给一次", async () => {
  const t = await setup();
  const b = await t.issue({ product: "hark", name: "Hark" });
  const first = await t.send(b.grant, "做 #1");
  assert.equal(first.manual?.line, MANUAL_PASTE_LINE.init);
  assert.match(first.manual!.text, new RegExp(`${INIT_MARK}[\\s\\S]*做 #1$`));
  // Hark 有发: 初始化写每轮归档到群, 不写回帖 (#635)
  assert.deepEqual(b.grant.perms, ["read", "send"]);
  assert.match(first.manual!.text, /\[Hark 归档\]/);
  assert.doesNotMatch(first.manual!.text, /回帖/);
  assert.doesNotMatch(first.manual!.text, /与 Hark 交流/, "Hark 自己不收与 Hark 交流的指南 (#899)");
  const again = await t.send(b.grant, "做 #2");
  assert.deepEqual(again.manual, { line: MANUAL_PASTE_LINE.reuse, text: "做 #2" });
  const r = (await t.req("u_in", MAPPING_ROUTES, "POST", `${t.agentPath(b.workspace!.tok)}/reset`)).body as unknown as AgentSessionReset;
  assert.equal(r.manual?.line, MANUAL_PASTE_LINE.reset);
  assert.match(r.manual!.text, new RegExp(INIT_MARK));
  assert.equal(r.session.gen, 2);
  assert.deepEqual((await t.send(b.grant, "做 #3")).manual, { line: MANUAL_PASTE_LINE.reuse, text: "做 #3" });
  assert.deepEqual(t.g.calls.filter((c) => !c.startsWith("GET")), [], "Hark 不经网关");
});

test("发送失败不算已初始化, 下一次照样补; 并发两次派活只发一遍初始化", async () => {
  const t = await setup();
  const { grant } = await t.issue();
  t.g.down = true;
  assert.equal(await t.fail(t.send(grant, "做 #1", { target: t.target })), 502);
  assert.equal(t.hub.mappings.session(grant.id)?.initAt, undefined);
  t.g.down = false;
  const [a, b] = await Promise.all([t.send(grant, "做 #2"), t.send(grant, "做 #3")]);
  assert.deepEqual([a.step, b.step], ["init", "reuse"]);
  assert.equal(t.g.convs.get("p0")!.filter((m) => m.includes(INIT_MARK)).length, 1);
});

test("权限与边界: 别人的网关 403, 第一次没给网关 409, 没经映射 409, 普通成员不能重置, 没派过活不能重置", async () => {
  const t = await setup();
  const b = await t.issue();
  assert.equal(await t.fail(t.send(b.grant, "做")), 409, "第一次要给网关与 Agent");
  const other = await t.issue({ name: "另一个" });
  const theirs = (await t.cloud.of("u_pa").add({ name: "别人的", base: CLOUD, token: CLOUD_TOKEN })).id;
  assert.equal(await t.fail(t.send(other.grant, "做", { target: { gateway: theirs, agentId: BOT } })), 403);
  assert.equal(await t.fail(t.send(b.grant, "做", { by: "u_x", target: t.target })), 403, "派活人要是颁发人或映射主人");
  assert.equal((await t.req("u_in", MAPPING_ROUTES, "POST", `${t.agentPath(b.workspace!.tok)}/reset`)).status, 409, "没派过活");
  await t.send(b.grant, "做", { target: t.target });
  assert.equal((await t.req("u_x", MAPPING_ROUTES, "POST", `${t.agentPath(b.workspace!.tok)}/reset`)).status, 403);
  assert.equal((await t.req("u_pa", MAPPING_ROUTES, "POST", `${t.agentPath(b.workspace!.tok)}/reset`)).status, 200, "映射主人可以");
  const plain = await t.issue({ workspace: false, name: "不经映射" });
  await assert.rejects(t.send(plain.grant, "做", { target: t.target }), (e: unknown) => e instanceof ApiFail && e.status === 409 && e.message === ERR_CTX_NO_SESSION);
});

test("跨工作区: 同一接入上别的工作区的 Agent, 经这个群看不到会话, 也重置, 吊销不了", async () => {
  const t = await setup();
  const conn = t.hub.of("u_pa").conns()[0]!.id;
  // 项目 j:b 只有 u_pa, 映射到同一接入的另一个工作区; 它的 Agent 令牌 id 落到 j:a 的群 G1 里来问
  t.projects.ensureProject(proj("j:b"));
  t.projects.joinProject("j:b", "u_pa", "admin");
  t.projects.place("1002", "j:b", 0);
  t.hub.mappings.put({ id: "map_b", scope: { kind: "project", id: "j:b" }, conn, ws: "f0f1", owner: "u_pa", created: 1 });
  const { grant } = await t.core.ctx.store.issue("u_pa", { kind: "cloud-user", product: "muse", name: "别处", scope: { kind: "room", channel: "1002" }, perms: ["read"], ttlMs: 86_400_000 });
  t.hub.mappings.link({ grant: grant.id, conn, tok: "cfff" }, "u_pa");
  t.hub.mappings.putSession({ grant: grant.id, gen: 1, initVersion: 1, via: "gateway", gateway: "gw_secret", agentId: "bot_b" } as never, "u_pa");
  const s = await t.req("u_x", MAPPING_ROUTES, "GET", `${t.agentPath("cfff")}/session`);
  assert.equal(s.status, 404, JSON.stringify(s.body));
  assert.equal((await t.req("u_pa", MAPPING_ROUTES, "POST", `${t.agentPath("cfff")}/reset`)).status, 404);
  assert.equal((await t.req("u_pa", MAPPING_ROUTES, "DELETE", t.agentPath("cfff"))).status, 404);
  assert.ok(t.core.ctx.store.grant(grant.id), "别处的授权还在");
});

test("吊销: 会话标结束, 记录全留着, 再派活 409", async () => {
  const t = await setup();
  const b = await t.issue();
  await t.send(b.grant, "做 #1", { target: t.target });
  await t.req("u_in", MAPPING_ROUTES, "POST", `${t.agentPath(b.workspace!.tok)}/reset`);
  assert.equal((await t.req("u_in", CTX_GRANT_ROUTES, "DELETE", `/ctx-grants/${b.grant.id}`)).status, 200);
  const rows = t.hub.mappings.sessions(b.grant.id);
  assert.equal(rows.length, 2, "两轮都在");
  assert.ok(rows[0]!.endedAt, "最新一轮标结束");
  assert.equal(rows[1]!.endedAt, undefined);
  assert.equal(await t.fail(t.send(b.grant, "做 #2")), 409, "吊销后不再派活");
});

test("初始化之后映射加了工作区 (#854): 同一对话再派活只有活本身, 不补工作区也不铸新令牌", async () => {
  const t = await setup();
  const { grant } = await t.issue();
  await t.send(grant, "做 #1", { target: t.target });
  const links = t.hub.mappings.linksByGrant(grant.id).length;
  const put = await t.req("u_pa", MAPPING_ROUTES, "PUT", "/mappings/j%3Aa", { binds: [{ conn: t.conn, ws: WS_ID }, { conn: t.conn, ws: WS2 }] });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  const again = await t.send(grant, "做 #2");
  assert.equal(again.step, "reuse");
  assert.deepEqual(t.g.convs.get("p0")!.slice(1), ["做 #2"]);
  assert.equal(t.hub.mappings.linksByGrant(grant.id).length, links, "没有补发连接令牌");
});

test("Hark 选了网关账号 (#640): 走网关, 令牌只读, 第一次派活发到那个账号", async () => {
  const t = await setup();
  const target = { ...t.target, accountId: ACCOUNT };
  const b = await t.issue({ product: "hark", name: "Hark", target });
  assert.deepEqual(b.grant.perms, ["read"]);
  assert.deepEqual(b.grant.target, { ...target, projectId: "p1" }, "自动接入 (#645) 记下送到的对话");
  assert.equal(b.delivered, true);
  assert.equal(t.g.convs.get("p1")!.length, 1, "接入说明已经网关发到新对话");
  const sent = t.g.convs.get("p1")![0]!;
  // #659: 主人口吻的一段, 令牌直接给, 不附链接, 不自我介绍; 两样工具接好并记住; 开归档时照实说
  assert.ok(!sent.includes("/agent-setup/"), "不附链接");
  assert.ok(sent.startsWith('你以 "Hark" 的身份帮我做事'), sent.slice(0, 40));
  assert.ok(sent.includes(`hxaioa ctx login https://`) && sent.includes(b.token), "登录命令带令牌");
  // #1327: 只读令牌经映射解析到的工作区没有直授, 接入说明列工作区但不给连接令牌
  assert.match(sent, /- 工作区, 按任务自己挑:/);
  assert.doesNotMatch(sent, /--login hx_/, "没直授不给工作区登录");
  assert.match(sent, /`hxaioa ctx read c_\w+`|`hxaioa ctx read \S+`/, "群 ID 看上下文");
  assert.match(sent, /HXAIOA_HOME.+长期记忆|长期记忆.+HXAIOA_HOME/s, "登录状态与重新接上的办法持久化");
  assert.match(sent, /你每轮的回复会归档到这个群。/, "开着归档就照实说");
  assert.match(sent, /- 知识库与引用 \(#953\)[\s\S]*hxaioa ctx kb/, "桥接与自动接入的接入说明带知识库与引用规矩 (#972)");
  // #661: 需求只来自这个对话, 群是只读上下文; 只读令牌不写怎么收 @, 经网关派 issue 照实写会转来
  assert.match(sent, /需求只来自我在这个对话里说的话/);
  // #672: 接了网关是桥接, 群里任何人的 @ 会转来, 回复发回群
  assert.match(sent, /是只读的上下文, 用来了解背景。/);
  assert.match(sent, /- 群里有人 @ 你: 群里任何人的 @ 会由我转到这个对话, 写明谁在哪个群说的; 你对那条的回复会以你的名字发回那个群/);
  assert.match(sent, /群里有人 @ 你派 issue \(做 #N\) 时, 我会把那条转到这个对话/);
  assert.doesNotMatch(sent, /ctx listen/, "只读令牌收不到 @, 不写怎么收");
  assert.doesNotMatch(sent, /派活|严格操作|我是这个账号的主人|待机|不要|禁止|只能/);
  const guide = await setupGuide(t.core, "https://aioa.test", b.token, null);
  assert.match(guide!.text, /服务端经我的网关发到你现在这个对话/);
  assert.match(guide!.text, /服务端会以 "Hark" 的身份把这轮回复全文发到 群 .+ 归档/, "如实写回复会被转进群");
  assert.match(guide!.text, /不能发: 令牌没有发消息的权限/);
  const r = (await t.send(b.grant, "做 #1")) as { manual?: unknown };
  assert.ok(!r.manual, "不再给手动贴的一句话");
  assert.equal(t.g.convs.get("p1")!.length, 2, "第一次派活进同一个对话");
});

test("颁发带 target 时校验网关属于颁发人 (#640): 别人的网关 403", async () => {
  const t = await setup();
  const theirs = (await t.cloud.of("u_pa").add({ name: "别人的", base: CLOUD, token: CLOUD_TOKEN })).id;
  const r = await t.req("u_in", CTX_GRANT_ROUTES, "POST", "/ctx-grants", {
    kind: "cloud-user", product: "hark", scope: { kind: "room", channel: G1 }, perms: ["read"], target: { gateway: theirs, agentId: BOT },
  });
  assert.equal(r.status, 403, JSON.stringify(r.body));
});

test("网关回复归档 (#641): 绑定这个对话的授权以自己的身份发进群, 对不上的不发", async () => {
  const t = await setup();
  const b = await t.issue({ product: "hark", name: "Hark", target: { ...t.target, accountId: ACCOUNT } });
  const r = await t.send(b.grant, "做 #1");
  const s = r.session as { accountId?: string; projectId?: string };
  assert.ok(s.accountId && s.projectId, "第一次派活记下了对话");
  assert.deepEqual(await replyArchive(t.core, { uid: "u_in", gateway: t.gw, accountId: s.accountId!, projectId: s.projectId!, text: "做完了", status: "done" }), { sent: 1 });
  assert.deepEqual(await replyArchive(t.core, { uid: "u_in", gateway: t.gw, accountId: s.accountId!, projectId: "别的对话", text: "x", status: "done" }), { sent: 0 });
  assert.deepEqual(await replyArchive(t.core, { uid: "u_x", gateway: t.gw, accountId: s.accountId!, projectId: s.projectId!, text: "x", status: "done" }), { sent: 0 }, "别人的网关不转");
});

test("管理里补选网关账号 (#640): 之前手动, 补选后下一句活自动发到网关新对话", async () => {
  const t = await setup();
  const b = await t.issue({ product: "hark", name: "Hark" });
  const first = await t.send(b.grant, "做 #1");
  assert.ok(first.manual, "没选账号时 Hark 手动贴");
  const p = await t.req("u_in", CTX_GRANT_ROUTES, "PATCH", `/ctx-grants/${b.grant.id}`, { target: t.target });
  assert.equal(p.status, 200, JSON.stringify(p.body));
  assert.deepEqual((p.body as { grant: CtxGrant }).grant.target, t.target);
  const second = await t.send((p.body as { grant: CtxGrant }).grant, "做 #2");
  assert.equal(second.step, "init", "换目标等于重置会话, 补发初始化");
  assert.equal(second.manual, undefined, "走网关");
  assert.equal(t.g.convs.get("p0")!.length, 1, "只发了补选后这一条");
  assert.match(t.g.convs.get("p0")!.at(-1)!, /做 #2$/);
});

test("管理里清掉网关账号 (#640): 下一句活回到手动贴", async () => {
  const t = await setup();
  const b = await t.issue({ product: "hark", name: "Hark", target: { ...t.target, accountId: ACCOUNT } });
  const first = await t.send(b.grant, "做 #1");
  assert.equal(first.manual, undefined, "先走网关");
  const p = await t.req("u_in", CTX_GRANT_ROUTES, "PATCH", `/ctx-grants/${b.grant.id}`, { target: null });
  assert.equal(p.status, 200, JSON.stringify(p.body));
  assert.equal((p.body as { grant: CtxGrant }).grant.target, null, "目标已清掉");
  const second = await t.send((p.body as { grant: CtxGrant }).grant, "做 #2");
  assert.equal(second.step, "init", "清目标等于重置会话, 补发初始化");
  assert.ok(second.manual, "回到手动贴");
  assert.equal(t.g.convs.get("p1")!.length, 2, "清目标后不再往网关发 (接入说明与第一句活各一条)");
});

test("回复归档开关 (#641): 关掉后不再转, 重新打开继续转", async () => {
  const t = await setup();
  const b = await t.issue({ product: "hark", name: "Hark", target: { ...t.target, accountId: ACCOUNT } });
  const r = await t.send(b.grant, "做 #1");
  const s = r.session as { accountId?: string; projectId?: string };
  assert.ok(s.accountId && s.projectId);
  const x = { uid: "u_in", gateway: t.gw, accountId: s.accountId!, projectId: s.projectId!, text: "做完了", status: "done" };
  assert.deepEqual(await replyArchive(t.core, x), { sent: 1 });
  const off = await t.req("u_in", CTX_GRANT_ROUTES, "PATCH", `/ctx-grants/${b.grant.id}`, { archive: false });
  assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.equal((off.body as { grant: CtxGrant }).grant.archive, false);
  assert.deepEqual(await replyArchive(t.core, x), { sent: 0 }, "关掉后不再转");
  const on = await t.req("u_in", CTX_GRANT_ROUTES, "PATCH", `/ctx-grants/${b.grant.id}`, { archive: true });
  assert.equal(on.status, 200);
  assert.equal((on.body as { grant: CtxGrant }).grant.archive, undefined, "打开不存字段");
  assert.deepEqual(await replyArchive(t.core, x), { sent: 1 }, "打开后继续转");
});

test("回复按信息流展示 (#710): PATCH 只收布尔, 关掉存 false, 打开不存字段", async () => {
  const t = await setup();
  const b = await t.issue({ product: "hark", name: "Hark", target: { ...t.target, accountId: ACCOUNT } });
  const bad = await t.req("u_in", CTX_GRANT_ROUTES, "PATCH", `/ctx-grants/${b.grant.id}`, { feed: "off" });
  assert.equal(bad.status, 400);
  const off = await t.req("u_in", CTX_GRANT_ROUTES, "PATCH", `/ctx-grants/${b.grant.id}`, { feed: false });
  assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.equal((off.body as { grant: CtxGrant }).grant.feed, false);
  assert.equal(t.core.ctx.store.grant(b.grant.id)!.feed, false, "存进令牌");
  const on = await t.req("u_in", CTX_GRANT_ROUTES, "PATCH", `/ctx-grants/${b.grant.id}`, { feed: true });
  assert.equal((on.body as { grant: CtxGrant }).grant.feed, undefined, "打开不存字段");
});

test("自动接入送不到 (#645): 报 502, 刚发的令牌收回", async () => {
  const t = await setup();
  t.g.sendDown = true;
  const r = await t.req("u_in", CTX_GRANT_ROUTES, "POST", "/ctx-grants", { kind: "cloud-user", product: "hark", name: "Hark", scope: { kind: "room", channel: G1 }, perms: ["read"], target: { ...t.target, accountId: ACCOUNT } });
  assert.equal(r.status, 502, JSON.stringify(r.body));
  assert.match((r.body as { error: string }).error, /网关没送到/);
  assert.ok(!t.core.ctx.store.grants("u_in").some((g) => g.name === "Hark" && !g.revokedAt), "不留半条");
});

test("直接发送带任务 (#693): 经网关送到新对话的接入说明里有主人在面板写的任务原话", async () => {
  const t = await setup();
  const task = "盯后端群的报错, 有人 @ 你时先读前文再回复";
  const b = await t.issue({ product: "hark", name: "Hark", target: { ...t.target, accountId: ACCOUNT }, task });
  assert.equal(b.delivered, true);
  const sent = [...t.g.convs.values()].flat();
  assert.equal(sent.length, 1, "只发了一段接入说明");
  assert.ok(sent[0]!.includes(task), "接入说明带着任务原话");
  assert.equal(b.grant.task, task, "任务记在授权上, 之后的初始化也能带");
});

test("Hark 类只看接入种类 (#899): 走网关的 Hark 也不收与 Hark 交流的指南", () => {
  assert.equal(agentAdapterOf("hark").manual, true);
  assert.equal(agentAdapterOf("muse").manual, false);
  assert.equal(agentAdapterOf(undefined).manual, false);
});

test("知识库与引用规矩 (#972): 版本至少 4; 提示词页能改; 没有 read 的令牌不带, 桥接转发不带", async () => {
  assert.ok(AGENT_INIT_VERSION >= 4);
  const t = await setup();
  const base = t.core.prompts;
  Object.assign(t.core, { prompts: { text: (id: string) => (id === "agent-kb-guide" ? "改过的引用规矩 KB-X" : base.text(id as never)) } });
  const target = { ...t.target, accountId: ACCOUNT };
  const b = await t.issue({ product: "hark", name: "Hark", target });
  const sent = [...t.g.convs.values()].flat().join("\n");
  assert.match(sent, /- 改过的引用规矩 KB-X/, "提示词页改了就按改的发");
  assert.ok(b.grant.perms.includes("read"));
  const { PROMPT_DEFAULTS } = await import("../src/prompts/defaults");
  assert.doesNotMatch(PROMPT_DEFAULTS["agent-mention-forward"], /kbGuide|ctx kb/, "桥接转发不注入 (#875)");
  const noRead = await t.req("u_in", CTX_GRANT_ROUTES, "POST", "/ctx-grants", { kind: "cloud-user", product: "muse", name: "只发", scope: { kind: "room", channel: G1 }, perms: ["send"], target });
  assert.equal(noRead.status, 200, JSON.stringify(noRead.body));
  {
    const all = [...t.g.convs.values()].map((c) => c.join("\n"));
    const mine = all.find((x) => x.includes('你以 "只发" 的身份'))!;
    assert.ok(mine, "没有 read 的令牌也送到了");
    assert.doesNotMatch(mine, /hxaioa ctx kb/, "没有 read 查不了知识库, 不教它引用");
  }
});

test("增量只补没收过的 (#2403): 第 8 版的会话补第 2 到 10 版, 第 9 版的只补新版 Hark 指南, Hark 类第 9 版的什么都不补", async () => {
  assert.equal(AGENT_INIT_VERSION, 10);
  const t = await setup();
  const flat = () => [...t.g.convs.values()].flat();
  // 先按第 from 版初始化, 再按当前版本派活, 回这次补的那一条 (网关发的或手动贴的)
  const bump = async (grant: CtxGrant, from: number, target?: typeof t.target) => {
    await t.send(grant, "旧活", { version: from, ...(target ? { target } : {}) });
    const before = flat().length;
    const out = await t.send(grant, "新活");
    return { step: out.step, text: out.manual?.text ?? flat().slice(before).join("\n") };
  };
  const a = await bump((await t.issue({ name: "老会话" })).grant, 8, t.target);
  assert.equal(a.step, "delta");
  assert.match(a.text, /从第 8 版更新到第 10 版/);
  for (const n of [2, 4, 5, 6, 7, 8, 9]) assert.match(a.text, new RegExp(`\\(第 ${n} 版\\)`), `第 8 版的会话补第 ${n} 版`);
  assert.equal(a.text.match(/与 Hark 交流/g)?.length, 1, "Hark 指南只给一次");
  assert.match(a.text, /背景: 在做什么/, "带新版指南正文 (#2405)");
  assert.match(a.text, /新活$/);

  const b = await bump((await t.issue({ name: "九版会话" })).grant, 9, t.target);
  assert.equal(b.step, "delta");
  assert.match(b.text, /从第 9 版更新到第 10 版/);
  assert.match(b.text, /与 Hark 交流 \(第 3 版, 第 10 版改写\)[\s\S]*背景: 在做什么[\s\S]*已解决: /, "只补改写后的 Hark 指南");
  assert.doesNotMatch(b.text, /第 [2-9] 版\)|知识库与引用 \(第 4 版\)|hxaioa ctx kb/, "不重注第 2 到 9 版与知识库那几条");
  assert.doesNotMatch(b.text, new RegExp(INIT_MARK), "不重发整段");

  const h = await bump((await t.issue({ product: "hark", name: "Hark" })).grant, 9);
  assert.equal(h.step, "delta", "版本照记");
  assert.equal(h.text, "新活", "Hark 类不收 Hark 指南, 第 9 版之后没有别的要补, 只有活本身");
});
