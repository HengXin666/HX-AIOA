import assert from "node:assert/strict";
import { test } from "node:test";
import { MAPPING_TOKEN_EXPIRES, PATH_CTX_ME, type CtxGrant, type CtxMe, type CtxGrantIssued, type Mapping, type Project } from "@hx-aioa/protocol";
import { agentSetupPage, setupGuide } from "../src/agent-setup-page";
import { ERR_CTX_NO_WORKSPACE } from "../src/ctx/constants";
import { workspacesFor, workspacesToAgent } from "../src/ctx/grant-points";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { handleCtx } from "../src/ctx/route";
import { CtxService } from "../src/ctx/service";
import { ApiFail } from "../src/http";
import { MAPPING_ROUTES } from "../src/hxoa/mapping-api";
import { MappingStore } from "../src/hxoa/mapping";
import { HxoaHub } from "../src/hxoa/plugin";
import { listFor } from "../src/hxoa/logical";
import { BASE as HUB, OWNER_UID, call, chatCore, memberWho } from "./chat-core";
import { hxoaHost } from "./hxoa-aspects";

// #612 P7: 云 Agent 经工作区映射一次拿两把令牌 (外接令牌 + hxoa 连接令牌), 网页指引一起给, 吊销的三条路都一起收回
const env = { TOKEN_SECRET: "s3cret" } as never;
const ADMIN = "hxadm_abcdefgh12345678";
const HXOA = "https://h.example";
const WS = "w:team";
const G1 = "1001";
const WS_ID = "a1b2";
const WS2 = "b2c3";
const DAY = 86_400_000;
// 工作区一段末尾引导用列表命令 (#749)
const WS_GUIDE = "- 工作区会变 (主人加或撤权限, 机器上下线): 随时用 `hxaioa workspaces` 查最新列表, 每项给出现在该连哪台和登录; `hxaioa workspaces --prompt <名字>` 拿那台 hxoad 的连接提示词。";

/** 假 hxoad: 管理接口只认 ADMIN; 建连接令牌回一次密钥; 连接令牌调 /v1/hello, 删了回 401; down 时连不上。 */
function fakeHxoad() {
  const live = new Map<string, string>();
  const f = { down: false, n: 0, live, labels: [] as string[], failWs: "", tokDown: false };
  const net = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (f.down) throw new TypeError("fetch failed");
    const u = new URL(String(input));
    const method = init?.method ?? "GET";
    const auth = new Headers(init?.headers).get("Authorization") ?? "";
    if (u.pathname === "/v1/hello" && !auth.includes("hxadm_")) return [...live.values()].some((s) => auth === `Bearer ${s}`) ? Response.json({ ok: true }) : Response.json({ ok: false, error: "令牌无效" }, { status: 401 });
    if (auth !== `Bearer ${ADMIN}`) return Response.json({ ok: false, error: "管理令牌无效" }, { status: 401 });
    const k = `${method} ${u.pathname.replace("/v1/admin", "")}`;
    if (k === "GET /hello") return Response.json({ ok: true, server: "hxoad/2.15.0", admin: "aioa", public_url: HXOA });
    if (k === "GET /state") return Response.json({ ok: true, server: "hxoad/2.15.0", public_url: HXOA, workspaces: [{ id: WS_ID, name: "HX-AIOA", path: "/x", workers: true, exec: true, git: true, online: 0, tokens: f.labels.map((label, i) => ({ id: `l${i}`, label })) }, { id: WS2, name: "HX-Home", path: "/h", workers: true, exec: true, git: true, online: 0, tokens: [] }] });
    // 读状态通, 建令牌那一步隧道 502 空回 (vps hxoad 超时的样子) → HxoaDown
    if (f.tokDown && k.startsWith("POST /workspaces/")) return new Response("", { status: 502 });
    if (f.failWs && k === `POST /workspaces/${f.failWs}/tokens`) return Response.json({ ok: false, error: "工作区不在了" }, { status: 404 });
    if (k === `POST /workspaces/${WS_ID}/tokens` || k === `POST /workspaces/${WS2}/tokens`) {
      const label = (JSON.parse(String(init?.body)) as { label: string }).label;
      // 同 hxoad (state.go AddToken): 同工作区身份名唯一, 撞名回 "已经有叫"
      if (k === `POST /workspaces/${WS_ID}/tokens` && f.labels.includes(label)) return Response.json({ ok: false, error: `这个工作区已经有叫 ${label} 的连接` }, { status: 400 });
      const id = `t${++f.n}`;
      const secret = `hx_conn_${id}_0123456789`;
      live.set(id, secret);
      // 同 hxoad: 身份名只收字母数字 . _ -, 最长 32
      if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,31}$/.test(label)) return Response.json({ ok: false, error: "label 不合法" }, { status: 400 });
      f.labels.push(label);
      return Response.json({ ok: true, token: { id, label, secret }, prompt: `hxoa --base ${HXOA} --login ${secret}` });
    }
    const del = /^DELETE \/tokens\/(\w+)$/.exec(k);
    if (del) return live.delete(del[1]!) ? Response.json({ ok: true }) : Response.json({ ok: false, error: "没有这个令牌" }, { status: 404 });
    return Response.json({ ok: false, error: "not found" }, { status: 404 });
  };
  return { f, net: net as typeof fetch };
}

const proj = (id: string): Project => ({ id, workspace: WS, name: id, access: "invite", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });

// 项目 j:a: u_pa 管理员 (建映射), u_in 成员 (接入云 Agent); 群 G1 在 j:a 里, 映射挂在项目层, 群继承
async function setup(opts: { mapped?: boolean; hxoaOn?: boolean } = {}) {
  const t = chatCore(["u_pa", "u_in"]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const { f, net } = fakeHxoad();
  const hub = new HxoaHub(env, t.sql, OWNER_UID, net);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, l2a: hxoaHost(hub, () => t.core, () => opts.hxoaOn ?? true) });
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of ["u_pa", "u_in"]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj("j:a"));
  t.projects.joinProject("j:a", "u_pa", "admin");
  t.projects.joinProject("j:a", "u_in", "member");
  t.projects.place(G1, "j:a", 0);
  t.chats.patchChat(G1, { title: "后端" });
  const conn = (await hub.of("u_pa").add({ name: "本机", base: HXOA, token: ADMIN })).id;
  const req = (uid: string, routes: typeof CTX_GRANT_ROUTES, method: string, path: string, body?: unknown) =>
    call(t.core, routes, memberWho(uid), method, `/api/v1${path}`, body).catch((e: unknown) => {
      if (e instanceof ApiFail) return { status: e.status, etag: null, body: { error: e.message } as Record<string, unknown> };
      throw e;
    });
  if (opts.mapped ?? true) assert.equal((await req("u_pa", MAPPING_ROUTES, "PUT", "/mappings/j%3Aa", { conn, ws: WS_ID })).status, 200);
  const issue = (body: Record<string, unknown> = {}, uid = "u_pa") => req(uid, CTX_GRANT_ROUTES, "POST", "/ctx-grants", { kind: "cloud-user", product: "muse", scope: { kind: "room", channel: G1 }, perms: ["read", "listen", "send"], workspace: true, ...body });
  // 外接令牌能不能读 (ctx me), 连接令牌能不能调 hxoa (hello)
  const ctxMe = async (token: string, method = "GET") => (await handleCtx(t.core, new Request(new URL(HUB + PATH_CTX_ME), { method, headers: { Authorization: `Bearer ${token}` } }), new URL(HUB + PATH_CTX_ME))).status;
  const hxoaHello = async (secret: string) => (await net(`${HXOA}/v1/hello`, { headers: { Authorization: `Bearer ${secret}` } })).status;
  const dump = () => JSON.stringify(["ctx_grant", "p_hengxin666_hxoa_links", "p_hengxin666_hxoa_conn"].map((tb) => t.sql.exec(`SELECT * FROM ${tb}`).toArray()));
  const meBody = async (token: string) => (await handleCtx(t.core, new Request(new URL(HUB + PATH_CTX_ME), { headers: { Authorization: `Bearer ${token}` } }), new URL(HUB + PATH_CTX_ME))).json() as Promise<CtxMe>;
  // 主人在工作区浮窗里把映射的全部绑定直授给这把令牌 (#1327: 只有直授的给登录)
  const direct = (grant: string) => {
    const m = hub.mappings.get({ kind: "project", id: "j:a" });
    hub.grantWs.set(grant, "u_pa", (m?.binds ?? []).map((b) => ({ key: b.key ?? `local:${b.conn}/${b.ws}`, conn: b.conn, ws: b.ws, name: b.name ?? b.ws, host: b.host ?? "", path: b.path ?? "" })));
  };
  return { ...t, ctx, hub, f, conn, req, issue, ctxMe, meBody, hxoaHello, dump, direct };
}

const issued = (r: { body: Record<string, unknown> }) => r.body as unknown as CtxGrantIssued;

test("接入: 一次颁发外接令牌与 hxoa 连接令牌, 都不过期; 网页指引两份登录都给; 连接令牌密钥不在回应, 列表与库里的明文中", async () => {
  const t = await setup();
  const r = await t.issue();
  assert.equal(r.status, 200);
  const b = issued(r);
  assert.equal(b.grant.expires, MAPPING_TOKEN_EXPIRES, "映射令牌不过期");
  const tok = b.workspace?.tok;
  assert.ok(tok);
  const secret = t.f.live.get(tok)!;
  assert.equal(t.hub.mappings.linkByGrant(b.grant.id)?.tok, tok);
  assert.equal(b.prompt, `帮我按照 ${HUB}/agent-setup/${b.token} 严格操作`, "还是一句话");
  assert.equal(JSON.stringify(r.body).includes(secret), false, "颁发回应不带连接令牌密钥");
  const list = await t.req("u_pa", CTX_GRANT_ROUTES, "GET", "/ctx-grants");
  assert.equal(JSON.stringify(list.body).includes(secret), false, "令牌列表不带");
  assert.equal(t.dump().includes(secret), false, "库里没有连接令牌明文");
  const before = await setupGuide(t.core, "https://aioa.test", b.token, null);
  assert.doesNotMatch(before!.text, /--login hx_/, "没直授时网页指引不给连接令牌 (#1327)");
  t.direct(b.grant.id);
  const g = await setupGuide(t.core, "https://aioa.test", b.token, null);
  assert.ok(g);
  assert.ok(g.text.includes(`hxaioa ctx login https://aioa.test ${b.token}`), "ctx 登录");
  assert.ok(g.text.includes(`hxoa --base ${HXOA} --login ${secret}`), "hxoa 登录");
  assert.match(g.text, /`hxaioa ctx done` 会连工作区令牌一起吊销/);
  assert.doesNotMatch(g.text, /事办完你就结束这把令牌/);
  assert.match(g.text, /有效期: 不过期/);
  assert.match(g.text, /两把令牌一起收回/);
  assert.equal(await t.ctxMe(b.token), 200, "ctx 能读");
  assert.equal(await t.hxoaHello(secret), 200, "hxoa 能连");
});

test("吊销 (令牌页): 一次吊销两把都 401, 关联与登录段清掉", async () => {
  const t = await setup();
  const b = issued(await t.issue());
  const secret = t.f.live.get(b.workspace!.tok)!;
  const r = await t.req("u_pa", CTX_GRANT_ROUTES, "DELETE", `/ctx-grants/${b.grant.id}`);
  assert.deepEqual(r.body, { ok: true });
  assert.equal(await t.ctxMe(b.token), 401);
  assert.equal(await t.hxoaHello(secret), 401);
  assert.equal(t.hub.mappings.linkByGrant(b.grant.id), null);
  assert.deepEqual(t.hub.mappings.linksByGrant(b.grant.id), []);
  assert.equal(await setupGuide(t.core, "https://aioa.test", b.token, null), null, "网页指引失效");
  assert.equal((await t.req("u_pa", CTX_GRANT_ROUTES, "DELETE", `/ctx-grants/${b.grant.id}`)).status, 404, "别人的或已删的 404");
});

test("吊销 (Agent 自己 ctx done): 连接令牌一起收回", async () => {
  const t = await setup();
  const b = issued(await t.issue());
  const secret = t.f.live.get(b.workspace!.tok)!;
  assert.equal(await t.ctxMe(b.token, "DELETE"), 200);
  assert.equal(await t.hxoaHello(secret), 401);
  assert.equal(t.hub.mappings.linkByGrant(b.grant.id), null);
});

test("吊销 (每天清理): 过期的有期限令牌若有关联, 连接令牌一起收回; 映射令牌不会被清", async () => {
  const t = await setup();
  const keep = issued(await t.issue());
  const now = Date.now();
  const old = await t.ctx.store.issue("u_pa", { kind: "cloud-user", name: "旧的", scope: { kind: "room", channel: G1 }, perms: ["read"], ttlMs: DAY }, now - 2 * DAY);
  const tok = (await t.hub.of("u_pa").issueToken(t.conn, WS_ID, "old")).id;
  t.hub.mappings.link({ grant: old.grant.id, conn: t.conn, tok }, "u_pa");
  assert.equal(await t.ctx.prune(now), 1);
  assert.equal(t.ctx.store.grant(old.grant.id), null);
  assert.equal(t.f.live.has(tok), false, "过期令牌的连接令牌删了");
  assert.ok(t.ctx.store.grant(keep.grant.id), "映射令牌还在");
  assert.ok(t.f.live.has(keep.workspace!.tok));
});

test("hxoad 离线时吊销: 外接令牌照删, 连接令牌记待删 (pending), 群信息读到在线时补删", async () => {
  const t = await setup();
  const b = issued(await t.issue());
  const tok = b.workspace!.tok;
  t.f.down = true;
  assert.deepEqual((await t.req("u_pa", CTX_GRANT_ROUTES, "DELETE", `/ctx-grants/${b.grant.id}`)).body, { ok: true, pending: true });
  assert.equal(await t.ctxMe(b.token), 401);
  assert.deepEqual(t.hub.mappings.unrevoked(t.conn), [tok]);
  t.f.down = false;
  await t.req("u_pa", MAPPING_ROUTES, "GET", `/chats/${G1}/workspace`);
  assert.equal(t.f.live.has(tok), false, "在线后补删");
  assert.deepEqual(t.hub.mappings.unrevoked(t.conn), []);
});

// #926: 接不上工作区不整单失败: 授权照发只接消息, 逐项回结果; 本地 Agent 与参数错仍拒
test("接不上工作区不整单失败: hxoad 连不上 / 工作区层 / 没映射都照发外接令牌, 逐项说明跳过; 本地 Agent 400; workspace 不是布尔 400", async () => {
  const t = await setup();
  t.f.down = true;
  const down = await t.issue();
  assert.equal(down.status, 200, "hxoad 连不上也接入");
  const d = issued(down);
  assert.equal(d.workspace, undefined);
  assert.deepEqual(d.workspaceReport?.map((i) => [i.name, i.state]), [["HX-AIOA", "skipped"]]);
  assert.match(d.workspaceReport?.[0]?.reason ?? "", /暂时连不上 hxoad/);
  const kept = t.ctx.store.grants("u_pa").find((g) => g.id === d.grant.id);
  assert.ok(kept && !kept.revokedAt && kept.workspace, "连不上不放弃 (#23186): 外接令牌与工作区标记都留着, 下次查清单补签");
  assert.equal(t.hub.mappings.linksByGrant(d.grant.id).length, 0);
  t.f.down = false;
  assert.equal((await t.issue({ kind: "local", product: "codex" })).status, 400);
  assert.equal((await t.issue({ workspace: "yes" })).status, 400);
  assert.equal(t.f.live.size, 0);
  // #1774 工作区层按它看得到各群的映射接 (颁发人名下的), 不再整段跳过
  const wide = issued(await t.issue({ scope: { kind: "workspace", id: WS }, name: "全工作区" }));
  assert.deepEqual(wide.workspaceReport?.map((i) => i.state), ["linked"]);
  const bare = await setup({ mapped: false });
  const nb = issued(await bare.issue());
  assert.equal(nb.workspace, undefined);
  assert.match(nb.workspaceReport?.[0]?.reason ?? "", /没有工作区映射/);
  const nw = issued(await bare.issue({ scope: { kind: "workspace", id: WS }, name: "全工作区" }));
  assert.deepEqual(nw.workspaceReport?.map((i) => i.state), ["skipped"]);
  assert.match(nw.workspaceReport?.[0]?.reason ?? "", /整个工作区/);
  assert.equal(bare.ctx.store.grants("u_pa").filter((g) => !g.revokedAt).length, 2, "照发");
});

test("接入时签发连不上 (#23186): 保留标记与直授, 查清单补签拿到登录; 明确被拒才去掉标记; 在线没登录必有原因", async () => {
  const t = await setup();
  t.f.tokDown = true;
  const b = issued(await t.issue({ perms: ["read", "send", "dispatch"] }));
  assert.equal(b.workspace, undefined);
  assert.match(b.workspaceReport?.[0]?.reason ?? "", /暂时连不上 hxoad.*自动补签/);
  assert.ok(t.ctx.store.grants("u_pa").find((g) => g.id === b.grant.id)?.workspace, "标记留着");
  const miss = await listFor(t.core, t.hub, { grant: b.grant, token: b.token });
  assert.match(miss.workspaces[0]?.note ?? "", /签发登录时连不上 hxoad/, "在线没登录说清原因, 不静默");
  assert.equal(miss.workspaces[0]?.login, undefined);
  t.f.tokDown = false;
  const got = await listFor(t.core, t.hub, { grant: b.grant, token: b.token });
  assert.match(got.workspaces[0]?.login ?? "", /--login hx_conn_/, "下次查清单补签拿到登录");
  assert.equal(t.hub.mappings.linksByGrant(b.grant.id).length, 1);
  // 明确被拒: 去掉标记, 原因带原话
  const t2 = await setup();
  t2.f.failWs = WS_ID;
  const r = issued(await t2.issue({ perms: ["read", "send", "dispatch"] }));
  assert.match(r.workspaceReport?.[0]?.reason ?? "", /hxoad 拒绝建连接令牌: .*工作区不在了/);
  assert.ok(!t2.ctx.store.grants("u_pa").find((g) => g.id === r.grant.id)?.workspace, "被拒才去掉标记");
});

test("没有切面接上 workspace (没有账号启用 hxoa): 照发, 逐项写这里接不了工作区", async () => {
  const t = await setup({ hxoaOn: false });
  const r = await t.issue();
  assert.equal(r.status, 200);
  assert.deepEqual(issued(r).workspaceReport, [{ name: "工作区", state: "skipped", reason: ERR_CTX_NO_WORKSPACE }]);
  assert.equal(t.ctx.store.grants("u_pa").filter((g) => !g.revokedAt).length, 1);
});

test("多个绑定里一个建不了: 其余照接不回滚, 逐项结果写清哪项跳过为什么", async () => {
  const t = await setup({ mapped: false });
  const vps = (await t.hub.of("u_pa").add({ name: "VPS", base: HXOA, token: ADMIN })).id;
  await t.req("u_pa", MAPPING_ROUTES, "PUT", "/mappings/j%3Aa", { binds: [{ conn: t.conn, ws: WS_ID, note: "主仓" }, { conn: vps, ws: WS2 }] });
  t.f.failWs = WS2;
  const b = issued(await t.issue());
  assert.ok(b.workspace?.tok, "接上的那个照给");
  assert.deepEqual(b.workspaceReport?.map((i) => [i.name, i.state]), [["主仓", "linked"], ["HX-Home", "skipped"]]);
  assert.match(b.workspaceReport?.[1]?.reason ?? "", /工作区不在了/);
  assert.deepEqual(t.hub.mappings.linksByGrant(b.grant.id).map((l) => l.ws), [WS_ID]);
  assert.ok(t.ctx.store.grants("u_pa").find((g) => g.id === b.grant.id)?.workspace, "部分接上仍是经映射接入");
});

test("不要工作区时照旧: 有期限, 不建 hxoa 令牌, 网页指引没有 hxoa 段, 办完 ctx done", async () => {
  const t = await setup();
  const b = issued(await t.issue({ workspace: undefined }));
  assert.equal(b.workspace, undefined);
  assert.ok(b.grant.expires < Date.now() + 365 * DAY);
  assert.equal(t.f.live.size, 0);
  const g = await setupGuide(t.core, "https://aioa.test", b.token, null);
  assert.doesNotMatch(g!.text, /hxoa --base/);
  assert.match(g!.text, /用完运行 `hxaioa ctx done`/);
  assert.match(g!.text, /有效期: 到 \d{4}-\d\d-\d\d \d\d:\d\d UTC 自动失效/, "写明具体到期时间");
});

test("Hark 经映射接入: 读与发, 不在群里领单; 网页指引写明发只用来归档, 主人在对话里交代, 没有监听步骤", async () => {
  const t = await setup();
  const b = issued(await t.issue({ product: "hark" }));
  assert.deepEqual((b.grant as CtxGrant).perms, ["read", "send"]);
  t.direct(b.grant.id);
  const g = await setupGuide(t.core, "https://aioa.test", b.token, null);
  assert.doesNotMatch(g!.text, /派活/);
  assert.match(g!.text, /用来把每轮回复归档到群/);
  assert.match(g!.text, /我会在这个对话里直接说要你做的事/);
  assert.match(g!.text, /不收 @/);
  assert.doesNotMatch(g!.text, /ctx listen/);
  assert.match(g!.text, /hxoa --base/);
  assert.equal((await t.issue({ product: "hark", perms: ["listen"], name: "Hark 2" })).status, 400, "只剩不允许的权限时拒收");
  const plain = issued(await t.issue({ product: "hark", workspace: false, name: "Hark 3" }));
  assert.deepEqual(plain.grant.perms, ["read", "send"], "不经映射的 Hark 也只有读与发 (发只用来归档, 没有监听, #635)");
});

test("Agent 名带空格或中文 (Hark 2, 写周报的 Hark) 也能接工作区: 身份名换成 hxoa 认的写法, 纯中文用产品名, 重名加后缀 (#698)", async () => {
  const t = await setup();
  for (const name of ["Hark 2", "写周报的 Hark", "周报", "日报"]) assert.equal((await t.issue({ product: "hark", name })).status, 200, name);
  assert.equal((await t.issue({ product: "other", name: "小助手" })).status, 200, "产品是 other 也不挡");
  assert.deepEqual(t.f.labels, ["hark-2", "hark", "hark-3", "hark-4", "agent"]);
});

// #657: 接入说明页直接出 Markdown, 浏览器拿同一份纯文本; 写明是谁的什么系统与令牌权限; 打开照旧记下读取时间
test("接入说明页 (#657): 默认 text/markdown, Accept 带 text/html 时 text/plain, 吊销后 404 也是 Markdown", async () => {
  const t = await setup();
  const b = issued(await t.issue({ workspace: undefined }));
  const url = new URL(`https://aioa.test/agent-setup/${b.token}`);
  const res = await agentSetupPage(t.core, new Request(url), url);
  assert.ok(res);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Content-Type"), "text/markdown; charset=utf-8");
  assert.equal(res.headers.get("Cache-Control"), "no-store");
  const md = await res.text();
  assert.ok(md.startsWith("# 接入 HX-AIOA · "), md.slice(0, 40));
  assert.doesNotMatch(md, /<html|<pre|派活/);
  assert.doesNotMatch(md, /HX-AIOA 是我自己部署的|这是什么/, "没有自我介绍与铺垫 (#659)");
  assert.match(md, /你以 ".+" 的身份帮我做事/);
  assert.match(md, /记进你的长期记忆/);
  assert.match(md, /## 令牌权限\n.+\n- 读: /);
  assert.match(md, /- 撤销: 我随时可以在群资料 "群里的 Agent" 里结束你。你也可以运行 `hxaioa ctx done` 自己结束。/);
  assert.ok(t.ctx.store.grant(b.grant.id)?.opened, "打开记下读取时间 (agent.grant.open)");
  const html = await agentSetupPage(t.core, new Request(url, { headers: { Accept: "text/html,application/xhtml+xml,*/*;q=0.8" } }), url);
  assert.equal(html!.headers.get("Content-Type"), "text/plain; charset=utf-8");
  assert.equal(await html!.text(), md, "浏览器拿到同一份正文");
  await t.req("u_pa", CTX_GRANT_ROUTES, "DELETE", `/ctx-grants/${b.grant.id}`);
  const gone = await agentSetupPage(t.core, new Request(url), url);
  assert.equal(gone!.status, 404);
  assert.equal(gone!.headers.get("Content-Type"), "text/markdown; charset=utf-8");
  assert.match(await gone!.text(), /^# 接入链接无效/);
});

// #700: 一个项目绑多个工作区 (这里两条接入 本机 / VPS 指向同一台假 hxoad), 每个一把连接令牌, 上下文全部列出, 不替 Agent 选
test("多个工作区: 每个绑定一把连接令牌; 网页指引与 ctx me 列全部 (名字, 主机, 路径, 用途, HXOA_PROFILE), me 不带令牌; 吊销一起收回", async () => {
  const t = await setup({ mapped: false });
  const vps = (await t.hub.of("u_pa").add({ name: "VPS", base: HXOA, token: ADMIN })).id;
  const binds = [
    { conn: t.conn, ws: WS_ID, note: "主仓" },
    { conn: vps, ws: WS2 },
  ];
  const put = await t.req("u_pa", MAPPING_ROUTES, "PUT", "/mappings/j%3Aa", { binds });
  assert.equal(put.status, 200);
  const m = (put.body as { mapping: Mapping }).mapping;
  assert.deepEqual(m.binds, [
    { conn: t.conn, ws: WS_ID, note: "主仓", name: "HX-AIOA", path: "/x", host: "本机", key: `local:${t.conn}/${WS_ID}` },
    { conn: vps, ws: WS2, name: "HX-Home", path: "/h", host: "VPS", key: `local:${vps}/${WS2}` },
  ]);
  assert.equal(m.conn, t.conn, "旧客户端读第一个绑定");
  const b = issued(await t.issue());
  const links = t.hub.mappings.linksByGrant(b.grant.id);
  assert.deepEqual(links.map((l) => `${l.conn}/${l.ws}`).sort(), [`${t.conn}/${WS_ID}`, `${vps}/${WS2}`].sort());
  const secretOf = (ws: string) => t.f.live.get(links.find((l) => l.ws === ws)!.tok)!;
  const [s1, s2] = [secretOf(WS_ID), secretOf(WS2)];
  t.direct(b.grant.id);
  const g = await setupGuide(t.core, "https://aioa.test", b.token, null);
  assert.ok(g);
  assert.ok(g.text.includes("- 工作区, 按任务自己挑:"), g.text);
  assert.ok(g.text.includes(`  - HX-AIOA · 本机 · /x: 主仓, 登录 \`HXOA_PROFILE=hx-aioa hxoa --base ${HXOA} --login ${s1}\``), g.text);
  assert.ok(g.text.includes(`  - HX-Home · VPS · /h, 登录 \`HXOA_PROFILE=hx-home hxoa --base ${HXOA} --login ${s2}\``), g.text);
  const me = await t.meBody(b.token);
  assert.deepEqual(me.workspaces, [
    { name: "HX-AIOA", host: "本机", path: "/x", note: "主仓", base: HXOA, profile: "hx-aioa" },
    { name: "HX-Home", host: "VPS", path: "/h", base: HXOA, profile: "hx-home" },
  ]);
  assert.equal(JSON.stringify(me).includes(s1!), false, "me 不带连接令牌");
  const ctxText = await workspacesFor(t.core, { channel: G1 });
  assert.equal(ctxText, "- 工作区, 按任务自己挑:\n  - HX-AIOA · 本机 · /x: 主仓, `HXOA_PROFILE=hx-aioa`\n  - HX-Home · VPS · /h, `HXOA_PROFILE=hx-home`\n" + WS_GUIDE, "群里 @ 转发与定时巡群 next 带的一段: 不带令牌");
  await t.req("u_pa", CTX_GRANT_ROUTES, "DELETE", `/ctx-grants/${b.grant.id}`);
  assert.equal(await t.hxoaHello(s1!), 401);
  assert.equal(await t.hxoaHello(s2!), 401);
});

test("多个工作区: 旧客户端 PUT {conn, ws} 当一个绑定; 别人的接入, 重复绑定与超过上限 400", async () => {
  const t = await setup({ mapped: false });
  const one = await t.req("u_pa", MAPPING_ROUTES, "PUT", "/mappings/j%3Aa", { conn: t.conn, ws: WS_ID });
  assert.equal(one.status, 200);
  assert.deepEqual((one.body as { mapping: Mapping }).mapping.binds.map((x) => x.ws), [WS_ID]);
  assert.equal((await t.req("u_pa", MAPPING_ROUTES, "PUT", "/mappings/j%3Aa", { binds: [{ conn: t.conn, ws: WS_ID }, { conn: t.conn, ws: WS_ID }] })).status, 400, "同一个工作区绑两次");
  assert.equal((await t.req("u_pa", MAPPING_ROUTES, "PUT", "/mappings/j%3Aa", { binds: [] })).status, 400, "空列表用 DELETE");
  assert.equal((await t.req("u_pa", MAPPING_ROUTES, "PUT", "/mappings/j%3Aa", { binds: [{ conn: "nope", ws: WS_ID }] })).status, 400, "不是自己的接入");
});

test("迁移: 一个范围一个工作区时的旧库 (映射只有 conn / ws, 关联与登录各一张表) 升级后读出单元素 binds, 关联照用", async () => {
  const t = chatCore([]);
  t.sql.exec("CREATE TABLE hxoa_mapping (skey TEXT PRIMARY KEY, u TEXT NOT NULL, body TEXT NOT NULL)");
  t.sql.exec("CREATE TABLE hxoa_link (grant TEXT PRIMARY KEY, conn TEXT NOT NULL, tok TEXT NOT NULL, u TEXT NOT NULL)");
  t.sql.exec("CREATE TABLE hxoa_login (grant TEXT PRIMARY KEY, base TEXT NOT NULL, sealed TEXT NOT NULL, u TEXT NOT NULL)");
  const old = { id: "map_1", scope: { kind: "project", id: "j:a" }, conn: "c1", ws: WS_ID, owner: "u_pa", created: 5 };
  t.sql.exec("INSERT INTO hxoa_mapping VALUES (?, ?, ?)", "j:a", "u_pa", JSON.stringify(old));
  t.sql.exec("INSERT INTO hxoa_link VALUES (?, ?, ?, ?)", "ctx_1", "c1", "t9", "u_pa");
  t.sql.exec("INSERT INTO hxoa_login VALUES (?, ?, ?, ?)", "ctx_1", HXOA, "sealed", "u_pa");
  const store = new MappingStore(t.sql);
  const m = store.get({ kind: "project", id: "j:a" });
  assert.deepEqual(m?.binds, [{ conn: "c1", ws: WS_ID }]);
  assert.equal(m?.conn, "c1");
  assert.ok(JSON.parse(String(t.sql.exec("SELECT body FROM p_hengxin666_hxoa_mapping").one().body)).binds, "库里也写上了 binds");
  assert.deepEqual(store.linksByGrant("ctx_1"), [{ grant: "ctx_1", conn: "c1", tok: "t9", ws: "", base: HXOA, sealed: "sealed", owner: "u_pa" }]);
  assert.deepEqual(store.linkOf("c1", "t9"), { grant: "ctx_1", conn: "c1", tok: "t9" });
  assert.equal(t.sql.exec("SELECT name FROM sqlite_master WHERE name IN ('hxoa_link', 'hxoa_login')").toArray().length, 0, "旧表删了");
  assert.ok(store.usesConn("c1"));
  new MappingStore(t.sql);
  assert.equal(store.linksByGrant("ctx_1").length, 1, "再起一次不重复迁");
});

test("迁移完的库: 每次唤醒构造映射存储不扫 sqlite_master, 不写映射表 (#764)", () => {
  const t = chatCore([]);
  new MappingStore(t.sql);
  const seen: string[] = [];
  const spy = { exec: (q: string, ...b: unknown[]) => (seen.push(q), t.sql.exec(q, ...b)) } as unknown as SqlStorage;
  new MappingStore(spy);
  assert.deepEqual(seen.filter((q) => /sqlite_master|UPDATE p_hengxin666_hxoa_mapping/.test(q)), []);
});

test("后加的绑定 (#700): 已接入的 Agent 下一轮派活初始化时补发连接令牌并带上登录, 只补一次; 同时到的两次不重复建", async () => {
  const t = await setup();
  const b = issued(await t.issue());
  assert.equal(t.hub.mappings.linksByGrant(b.grant.id).length, 1);
  const vps = (await t.hub.of("u_pa").add({ name: "VPS", base: HXOA, token: ADMIN })).id;
  const put = await t.req("u_pa", MAPPING_ROUTES, "PUT", "/mappings/j%3Aa", { binds: [{ conn: t.conn, ws: WS_ID }, { conn: vps, ws: WS2, note: "跨仓规则" }] });
  assert.equal(put.status, 200);
  assert.equal(await workspacesFor(t.core, { grant: b.grant }), "- 工作区, 按任务自己挑:\n  - HX-AIOA · 本机 · /x, `HXOA_PROFILE=hx-aioa`\n  - HX-Home · VPS · /h: 跨仓规则, `HXOA_PROFILE=hx-home`\n" + WS_GUIDE, "只看不补");
  assert.equal(t.hub.mappings.linksByGrant(b.grant.id).length, 1);
  t.direct(b.grant.id);
  const made = t.f.n;
  const [first, again] = await Promise.all([workspacesToAgent(t.core, { grant: b.grant, channel: G1 }), workspacesToAgent(t.core, { grant: b.grant, channel: G1 })]);
  assert.equal(t.f.n, made + 1, "同时到的两次只建一把");
  const links = t.hub.mappings.linksByGrant(b.grant.id);
  const added = links.find((l) => l.ws === WS2);
  assert.ok(added, "补上了 VPS 那个工作区的关联");
  const secret = t.f.live.get(added.tok)!;
  assert.equal(await t.hxoaHello(secret), 200);
  const text = [first, again].find((s) => s.includes(secret)) ?? "";
  assert.ok(text.includes(`  - HX-Home · VPS · /h: 跨仓规则, 登录 \`HXOA_PROFILE=hx-home hxoa --base ${HXOA} --login ${secret}\``), text);
  assert.ok(text.includes("  - HX-AIOA · 本机 · /x, `HXOA_PROFILE=hx-aioa`"), "原有的不重发令牌");
  const later = await workspacesToAgent(t.core, { grant: b.grant });
  assert.equal(later.includes("--login"), false, "补过的不再给明文");
  assert.equal(t.f.n, made + 1);
  await t.req("u_pa", CTX_GRANT_ROUTES, "DELETE", `/ctx-grants/${b.grant.id}`);
  assert.equal(await t.hxoaHello(secret), 401, "吊销连补发的一起收");
});

test("后加的绑定: 没经映射接入的 (没有关联) 不补; 网页指引补的照颁发封好, 再读还在", async () => {
  const t = await setup();
  const plain = issued(await t.issue({ workspace: false }));
  const vps = (await t.hub.of("u_pa").add({ name: "VPS", base: HXOA, token: ADMIN })).id;
  const b = issued(await t.issue({ name: "Muse 2" }));
  await t.req("u_pa", MAPPING_ROUTES, "PUT", "/mappings/j%3Aa", { binds: [{ conn: t.conn, ws: WS_ID }, { conn: vps, ws: WS2 }] });
  t.direct(b.grant.id);
  const made = t.f.n;
  assert.equal((await workspacesToAgent(t.core, { grant: plain.grant })).includes("--login"), false);
  assert.equal(t.f.n, made, "没关联的不建");
  const g1 = await setupGuide(t.core, "https://aioa.test", b.token, null);
  assert.equal(t.f.n, made + 1);
  const secret = t.f.live.get(t.hub.mappings.linksByGrant(b.grant.id).find((l) => l.ws === WS2)!.tok)!;
  assert.ok(g1?.text.includes(secret), g1?.text);
  const g2 = await setupGuide(t.core, "https://aioa.test", b.token, null);
  assert.ok(g2?.text.includes(secret), "封好了, 再读网页指引还在");
  assert.equal(t.f.n, made + 1);
});
