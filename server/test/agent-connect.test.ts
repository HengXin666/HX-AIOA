import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENT_NAME_LONG, AGENT_NAME_MAX, AGENT_NAME_TAKEN, CTX_SOURCE_TYPE, FEATURED_PRODUCTS, PATH_CHAT_AGENT, PATH_CHAT_AGENTS, PATH_SETTINGS, SETTING_CONNECT_FEATURED, SETTING_CONNECT_TEMPLATES, DEFAULT_TEMPLATES, type ChatAgent, type CtxChatBots, type Project } from "@hx-aioa/protocol";
import { CONFIG_ROUTES } from "../src/api-config";
import { Config } from "../src/config";
import { CHAT_ROUTES, saveAgents } from "../src/api-chats";
import { ChatStore } from "../src/chat-store";
import type { Core } from "../src/core";
import { ERR_CTX_NAME_TAKEN } from "../src/ctx/constants";
import { pluginGrantActions } from "../src/ctx/grant-actions";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { CTX_MENTION_ROUTES } from "../src/ctx/mention";
import { handleCtx } from "../src/ctx/route";
import { CtxService } from "../src/ctx/service";
import { CtxStore } from "../src/ctx/store";
import { DEFAULT_BOOK } from "../src/prompts/book";
import { BASE, OWNER_UID, call, chatCore, memberWho, ownerWho } from "./chat-core";
import { memSql } from "./sql";

// 接入弹窗 (#586): 名称随请求提交并校验, 默认名按产品避开重名; 种类由数据推导, 不兜底成本地 Agent
const WS = "w:team";
const G1 = "1001";
const A = "u_a";
const B = "u_b";
const proj: Project = { id: "j:a", workspace: WS, name: "产品组", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 };

function fakeRegistry() {
  let n = 0;
  const key = () => ({ info: { id: `k${++n}` }, key: `secret${n}` });
  return { createSource: (s: object) => ({ ...s, id: `s${++n}` }), addKey: key, saveSource() {}, deleteKey() {}, source: () => null, key: () => null };
}

type Outcome = { status: number; error?: string };
const outcome = (p: Promise<{ status: number; body: unknown }>): Promise<Outcome> =>
  p.then(
    (r) => ({ status: r.status, error: (r.body as { error?: string }).error }),
    (e: { status: number; message: string }) => ({ status: e.status, error: e.message }),
  );

const ROOM_G1 = { kind: "room", channel: G1 };
const PROJECT_A = { kind: "project", id: "j:a" };
// 颁发成功后当成 Agent 已接入 (#661: 只有接入成功的才占名)
const joinIssued = <R extends { body: unknown }>(ctx: CtxService, r: R): R => {
  const id = (r.body as { grant?: { id: string } } | undefined)?.grant?.id;
  const g = id ? ctx.store.grant(id) : null;
  if (g) ctx.store.join(g);
  return r;
};
const grantAs = (t: ReturnType<typeof setup>, uid: string, scope: object, name: string) => outcome(call(t.core, CTX_GRANT_ROUTES, memberWho(uid), "POST", "/api/v1/ctx-grants", { scope, perms: ["read"], kind: "local", name }).then((r) => joinIssued(t.ctx, r)));
const pollAs = (t: ReturnType<typeof setup>, name: string, channel = G1) => outcome(call(t.core, CHAT_ROUTES, ownerWho, "POST", PATH_CHAT_AGENTS.replace("{channel}", channel), { reads: [], task: "看帖", name }));
const oneWins = (rs: Outcome[]) => assert.deepEqual(rs.map((r) => `${r.status} ${r.error ?? ""}`).sort(), ["200 ", `409 ${AGENT_NAME_TAKEN}`]);

function setup() {
  const t = chatCore([A, B]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) } });
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of [A, B]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj);
  t.projects.place(G1, "j:a", 0);
  const issue = async (uid: string, body: Record<string, unknown>) => call(t.core, CTX_GRANT_ROUTES, memberWho(uid), "POST", "/api/v1/ctx-grants", { scope: { kind: "room", channel: G1 }, perms: ["read", "listen", "send"], ...body }).then((r) => joinIssued(ctx, r)).catch((e: { status: number }) => ({ status: e.status, body: {} as never }));
  const bots = async () => (await call(t.core, CTX_MENTION_ROUTES, memberWho(A), "GET", `/api/v1/chats/${G1}/ctx`)).body as CtxChatBots;
  return { ...t, ctx, issue, bots };
}

test("默认名: 产品名, 群里已有同名 (含别人接入的) 加序号; 没点产品用种类名", async () => {
  const t = setup();
  assert.equal((await t.issue(A, { kind: "cloud-user", product: "hark" })).body.grant.name, "Hark");
  assert.equal((await t.issue(B, { kind: "cloud-user", product: "hark" })).body.grant.name, "Hark 2", "别人接入的同名也避开");
  assert.equal((await t.issue(A, { kind: "local", product: "codex" })).body.grant.name, "Codex");
  assert.equal((await t.issue(A, { kind: "local", product: "other" })).body.grant.name, "本地 Agent");
});

test("名称随请求提交: 去首尾空白, 空白与超长拒收, 自己重名 409", async () => {
  const t = setup();
  assert.equal((await t.issue(A, { kind: "cloud-user", product: "hark", name: "  写周报的 Hark " })).body.grant.name, "写周报的 Hark");
  for (const name of ["", "   ", "字".repeat(AGENT_NAME_MAX + 1), 7]) assert.equal((await t.issue(A, { kind: "local", name })).status, 400, `拒收 ${String(name)}`);
  assert.equal((await t.issue(A, { kind: "local", name: "字".repeat(AGENT_NAME_MAX) })).status, 200);
  assert.equal((await t.issue(A, { kind: "local", name: "写周报的 Hark" })).status, 409);
});

test("高级设置随请求生效: 权限, 谁能 @, 有效期", async () => {
  const t = setup();
  const r = (await t.issue(A, { kind: "cloud-user", product: "grok", perms: ["read", "send"], mention: { mode: "all" }, ttlDays: 7 })).body.grant;
  assert.deepEqual(r.perms, ["read", "send"]);
  // Hark 对群只读: 不经映射也只留读, 谁能 @ 记只有我 (#612 Hark 的边界, #635)
  const hark = (await t.issue(A, { kind: "cloud-user", product: "hark", perms: ["read", "listen", "send"], mention: { mode: "all" }, name: "Hark 只读" })).body.grant;
  assert.deepEqual([hark.perms, hark.mention], [["read", "send"], { mode: "self" }]);
  assert.deepEqual(r.mention, { mode: "all" });
  assert.ok(Math.abs(r.expires - r.created - 7 * 86_400_000) < 1000);
});

test("令牌的写动作 actions (#2273): 请求体里填了也不进令牌; 只有服务端按插件清单核过的才落库", async () => {
  const t = setup();
  const g = (await t.issue(A, { kind: "local", product: "codex", name: "塞动作", actions: ["hengxin666.codereview.submit"] })).body.grant;
  assert.equal(g.actions, undefined);
  assert.equal(t.ctx.store.grant(g.id)?.actions, undefined);
  const kernel = { get: () => ({ manifest: { contributes: { actions: [{ id: "a.p.go", write: true }] } } }) };
  const actions = pluginGrantActions({ kernel } as never, "a.p", ["a.p.go"]);
  const { grant } = await t.ctx.store.issue(A, { kind: "local", name: "插件颁", scope: { kind: "room", channel: G1 }, perms: ["read"], ttlMs: 60_000, actions });
  assert.deepEqual(t.ctx.store.grant(grant.id)?.actions, ["a.p.go"]);
});

test("种类: 没给时按产品推导, 与产品不符或认不出拒收, 不兜底本地", async () => {
  const t = setup();
  assert.equal((await t.issue(A, { product: "hark" })).body.grant.kind, "cloud-user", "没给 kind 时按只在云清单里的产品");
  assert.equal((await t.issue(A, { kind: "local", product: "manus" })).status, 400, "种类与产品不符拒收");
  assert.equal((await t.issue(A, { product: "codex" })).body.grant.kind, "local");
  assert.equal((await t.issue(A, {})).status, 400, "没种类也没产品");
  assert.equal((await t.issue(A, { kind: "local", product: "other" })).body.grant.kind, "local", "两边都有的产品看请求的种类");
});

test("在读列表带令牌名与产品; 发的消息来源盖上种类, 令牌结束后仍认得", async () => {
  const t = setup();
  const r = (await t.issue(A, { kind: "cloud-user", product: "grok", name: "Grok" })).body;
  const [bot] = (await t.bots()).bots;
  assert.equal(bot!.label, "Grok");
  assert.equal(bot!.product, "grok");
  assert.equal(bot!.kind, "cloud-user");
  const url = new URL(`${BASE}/api/v1/ctx/send`);
  const res = await handleCtx(t.core, new Request(url, { method: "POST", headers: { Authorization: `Bearer ${r.token}`, "Content-Type": "application/json" }, body: JSON.stringify({ room: G1, text: "收到" }) }), url);
  const { seq } = (await res.json()) as { seq: number };
  t.ctx.store.revoke(A, r.grant.id);
  const ev = t.store.bySeq(seq)!;
  assert.equal(ev.source.type, CTX_SOURCE_TYPE);
  assert.equal(ev.source.kind, "cloud-user");
  // 头像随信封走 (#1839): 与在读列表同一个, 手机系统推送照它画
  assert.ok(ev.source.face && Object.keys(ev.source.face).length);
  assert.deepEqual(ev.source.face, bot!.face);
});

test("开库时按数据改正种类: #534 补成本地的 Hark 令牌变成用户触发, 其余不动", () => {
  const sql = memSql();
  sql.exec("CREATE TABLE ctx_grant (id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, uid TEXT NOT NULL, body TEXT NOT NULL)");
  const row = (id: string, body: object) => sql.exec("INSERT INTO ctx_grant (id, hash, uid, body) VALUES (?, ?, ?, ?)", id, `h_${id}`, A, JSON.stringify({ id, ...body }));
  row("g1", { kind: "local", product: "hark" });
  row("g2", { kind: "local", product: "codex" });
  row("g3", {});
  row("g4", { kind: "cloud-user", product: "hark" });
  row("g5", { product: "codex" });
  row("g6", { kind: "cloud-user", product: "other" });
  const store = new CtxStore(sql);
  assert.deepEqual(["g1", "g2", "g3", "g4", "g5", "g6"].map((id) => store.grant(id)!.kind), ["cloud-user", "local", "local", "cloud-user", "local", "cloud-user"]);
  const again = sql.exec<{ body: string }>("SELECT body FROM ctx_grant ORDER BY id").toArray().map((r) => r.body);
  new CtxStore(sql);
  assert.deepEqual(sql.exec<{ body: string }>("SELECT body FROM ctx_grant ORDER BY id").toArray().map((r) => r.body), again, "重跑不改");
});

function pollCore() {
  const chats = new ChatStore(memSql());
  const core = {
    chats,
    prompts: DEFAULT_BOOK,
    rooms: { members: () => [] },
    users: { ownerId: () => "owner" },
    pipeline: { fromInput: async () => undefined },
    sockets: { toAllClients() {}, toV1Clients() {}, toEach() {}, chatSockets: () => [], toUser() {} },
    registry: fakeRegistry(),
    ctx: { store: { live: () => [] } },
  } as unknown as Core;
  const create = (body: unknown) => call(core, CHAT_ROUTES, ownerWho, "POST", PATH_CHAT_AGENTS.replace("{channel}", "c_demo"), body);
  return { create };
}

test("定时巡群: 名称校验同一套, 默认名按产品避开本群重名", async () => {
  const { create } = pollCore();
  assert.equal((await create({ reads: [], product: "hark", task: "看帖" })).body.agent.name, "Hark");
  assert.equal((await create({ reads: [], product: "hark", task: "看帖" })).body.agent.name, "Hark 2");
  assert.equal((await create({ reads: [], name: " 早报 ", task: "看帖" })).body.agent.name, "早报");
  for (const name of ["", " ", "字".repeat(AGENT_NAME_MAX + 1)]) assert.equal((await create({ reads: [], name })).status, 400);
});

test("同群重名 (#586): 定时巡群与外接令牌都按群里所有 Agent (含别人的) 判, 去首尾空白不分大小写, 回 AGENT_NAME_TAKEN", async () => {
  const t = setup();
  Object.assign(t.core, { registry: fakeRegistry() });
  const poll = (body: object) => call(t.core, CHAT_ROUTES, ownerWho, "POST", PATH_CHAT_AGENTS.replace("{channel}", G1), { reads: [], task: "看帖", ...body });
  const taken = async (uid: string, body: object) => call(t.core, CTX_GRANT_ROUTES, memberWho(uid), "POST", "/api/v1/ctx-grants", { scope: { kind: "room", channel: G1 }, perms: ["read"], kind: "cloud-user", ...body }).then(
    (r) => (joinIssued(t.ctx, r), { status: r.status, error: (r.body as { error?: string }).error }),
    (e: { status: number; message: string }) => ({ status: e.status, error: e.message }),
  );
  assert.equal((await t.issue(A, { kind: "cloud-user", product: "hark" })).body.grant.name, "Hark");
  assert.deepEqual(await taken(B, { name: " hark " }), { status: 409, error: AGENT_NAME_TAKEN }, "别人的令牌同名也拦");
  const dup = await poll({ name: "HARK" });
  assert.equal(dup.status, 409, "定时巡群与群里的令牌同名");
  assert.equal((dup.body as { error: string }).error, AGENT_NAME_TAKEN);
  assert.equal((await poll({ product: "hark" })).body.agent.name, "Hark 2", "没给名字时避开群里的令牌名");
  assert.equal((await poll({ name: "早报" })).status, 200);
  assert.equal((await poll({ name: " 早报" })).status, 409, "定时巡群之间同名");
  assert.deepEqual(await taken(B, { name: "早报" }), { status: 409, error: AGENT_NAME_TAKEN }, "令牌与本群定时巡群同名");
  assert.equal((await taken(B, { name: "早报 2" })).status, 200);
});

test("改名也按同群重名拦 (#586): 不能改成群里别的 Agent 的名字, 自己原来的名字不算", async () => {
  const t = setup();
  Object.assign(t.core, { registry: fakeRegistry() });
  const poll = async (name: string) => (await call(t.core, CHAT_ROUTES, ownerWho, "POST", PATH_CHAT_AGENTS.replace("{channel}", G1), { reads: [], task: "看帖", name })).body.agent as ChatAgent;
  const rename = (a: ChatAgent, name: string) => call(t.core, CHAT_ROUTES, ownerWho, "PATCH", PATH_CHAT_AGENT.replace("{channel}", G1).replace("{keyId}", a.keyId), { name }).then(
    (r) => ({ status: r.status, error: (r.body as { error?: string }).error, name: (r.body as { agent?: ChatAgent }).agent?.name }),
    (e: { status: number; message: string }) => ({ status: e.status, error: e.message, name: undefined }),
  );
  await t.issue(A, { kind: "cloud-user", product: "hark" });
  const early = await poll("早报");
  const late = await poll("晚报");
  assert.deepEqual(await rename(early, " hark "), { status: 409, error: AGENT_NAME_TAKEN, name: undefined }, "改成群里令牌的名字");
  assert.deepEqual(await rename(early, "晚报"), { status: 409, error: AGENT_NAME_TAKEN, name: undefined }, "改成本群另一个定时巡群的名字");
  assert.equal((await rename(early, "早报 ")).status, 200, "自己原来的名字不算重名");
  assert.equal((await rename(late, "日报")).name, "日报");
  assert.equal((await rename(early, "晚报")).name, "晚报", "别人改走后这个名字空出来了");
});

test("旧数据同名 / 超长时只改可读群, 200 (#586): 名字没变不校验长度与重名", async () => {
  const t = setup();
  Object.assign(t.core, { registry: fakeRegistry() });
  const poll = async (name: string) => (await call(t.core, CHAT_ROUTES, ownerWho, "POST", PATH_CHAT_AGENTS.replace("{channel}", G1), { reads: [], task: "看帖", name })).body.agent as ChatAgent;
  const patch = (a: ChatAgent, body: object) => call(t.core, CHAT_ROUTES, ownerWho, "PATCH", PATH_CHAT_AGENT.replace("{channel}", G1).replace("{keyId}", a.keyId), body).then(
    (r) => ({ status: r.status, reads: (r.body as { agent?: ChatAgent }).agent?.reads }),
    (e: { status: number }) => ({ status: e.status, reads: undefined }),
  );
  // PR 前的默认名是种类名, 名字上限也更长: 直接写成旧数据的样子
  await t.issue(A, { kind: "cloud-user", name: "云 Agent" });
  const long = "字".repeat(AGENT_NAME_MAX + 8);
  const [same, big] = [await poll("早报"), await poll("晚报")];
  const old = [{ ...same, name: "云 Agent" }, { ...big, name: long }];
  saveAgents(t.core, G1, old);
  assert.deepEqual(await patch(old[0], { name: "云 Agent", reads: [G1] }), { status: 200, reads: [G1] }, "与令牌同名的旧定时巡群只改群");
  assert.deepEqual(await patch(old[0], { name: " 云 agent ", reads: [] }), { status: 200, reads: [] }, "只差大小写空白也算没改名");
  assert.deepEqual(await patch(old[1], { name: long, reads: [] }), { status: 200, reads: [] }, "超长的旧名只改群");
  assert.equal((await patch(old[1], { name: `${long}多` })).status, 400, "真改名仍按上限");
  assert.equal((await patch(old[1], { name: "云 Agent" })).status, 409, "真改名仍判重名");
});

test("超长旧名只改大小写不能绕过上限 (#602): 原样带回放过, 改大小写按上限判, 上限内改大小写照存", async () => {
  const t = setup();
  Object.assign(t.core, { registry: fakeRegistry() });
  const long = "hark".repeat(10);
  await pollAs(t, "早报");
  await pollAs(t, "晚报 hark");
  const [early, late] = t.core.chats.chat(G1)?.agents ?? [];
  saveAgents(t.core, G1, [{ ...early, name: long }, late]);
  const patch = (a: ChatAgent, body: object) => outcome(call(t.core, CHAT_ROUTES, ownerWho, "PATCH", PATH_CHAT_AGENT.replace("{channel}", G1).replace("{keyId}", a.keyId), body));
  const names = () => (t.core.chats.chat(G1)?.agents ?? []).map((a) => a.name);
  assert.deepEqual(await patch(early, { name: long, reads: [G1] }), { status: 200, error: undefined }, "40 字旧名原样带回");
  assert.deepEqual(await patch(early, { name: ` ${long} `, reads: [] }), { status: 200, error: undefined }, "只差首尾空白也放过");
  assert.deepEqual(await patch(early, { name: long.toUpperCase() }), { status: 400, error: AGENT_NAME_LONG }, "只改大小写按上限判");
  assert.deepEqual(await patch(late, { name: "晚报 HARK" }), { status: 200, error: undefined }, "上限内只改大小写照存");
  assert.deepEqual(names(), [long, "晚报 HARK"]);
});

test("令牌名只在同一范围判重名: 我在别的群用过的名字不拦, 默认名也不加序号", async () => {
  const t = setup();
  const G2 = "1002";
  t.projects.place(G2, "j:a", 1);
  const inG2 = (body: Record<string, unknown>) => t.issue(A, { scope: { kind: "room", channel: G2 }, kind: "cloud-user", ...body });
  assert.equal((await t.issue(A, { kind: "cloud-user", product: "hark" })).body.grant.name, "Hark");
  assert.equal((await inG2({ product: "hark" })).body.grant.name, "Hark", "B 群的默认名不因 A 群的 Hark 变成 Hark 2");
  assert.equal((await inG2({ name: "早报" })).status, 200);
  assert.equal((await t.issue(A, { kind: "cloud-user", name: "早报" })).status, 200, "A 群可以再用 B 群的名字");
  const proj = (name: string) => t.issue(A, { scope: { kind: "project", id: "j:a" }, kind: "local", name }).then((r) => r.status);
  assert.equal(await proj("项目助手"), 200);
  assert.deepEqual(await grantAs(t, A, PROJECT_A, "项目助手"), { status: 409, error: ERR_CTX_NAME_TAKEN }, "同一项目范围里我的令牌同名, 回原错误");
});

test("单独展示的产品 (#589): 实例设置 connectFeatured 校验后随本群在读下发, 没设用协议默认", async () => {
  const t = setup();
  const config = new Config(fakeStorage());
  Object.assign(t.core, { config });
  const patch = (body: unknown) => call(t.core, CONFIG_ROUTES, ownerWho, "PATCH", PATH_SETTINGS, body).then((r) => r.status, (e: { status: number }) => e.status);
  assert.deepEqual((await t.bots()).featured, FEATURED_PRODUCTS);
  for (const bad of [[], "hark", { local: ["claude"] }, { local: ["hark"], cloud: [] }, { local: [], cloud: ["other"] }, { local: ["claude"], cloud: ["nope"] }]) assert.equal(await patch({ [SETTING_CONNECT_FEATURED]: bad }), 400, `拒收 ${JSON.stringify(bad)}`);
  assert.equal(await patch({ [SETTING_CONNECT_FEATURED]: { local: ["codex", "codex", "gemini"], cloud: ["manus"] } }), 200);
  assert.deepEqual((await t.bots()).featured, { local: ["codex", "gemini"], cloud: ["manus"] }, "去重后原样下发, 不在默认里的产品也能单独展示");
  assert.equal(await patch({ [SETTING_CONNECT_FEATURED]: null }), 200);
  assert.deepEqual((await t.bots()).featured, FEATURED_PRODUCTS, "删掉设置回到默认");
});

test("任务模板 (#705): 随本群在读下发, 实例设置 connectTemplates 校验后整份覆盖, 切点 agent.connect.templates 能按群改", async () => {
  const t = setup();
  const config = new Config(fakeStorage());
  Object.assign(t.core, { config });
  const patch = (body: unknown) => call(t.core, CONFIG_ROUTES, ownerWho, "PATCH", PATH_SETTINGS, body).then((r) => r.status, (e: { status: number }) => e.status);
  assert.deepEqual((await t.bots()).templates, DEFAULT_TEMPLATES, "没设用仓库自带的");
  assert.equal(await patch({ [SETTING_CONNECT_TEMPLATES]: [{ id: "x" }] }), 400, "坏数据拒收");
  const mine = { ...DEFAULT_TEMPLATES[1]!, id: "mine", name: "组内周报", routes: ["cloud-poll"] };
  assert.equal(await patch({ [SETTING_CONNECT_TEMPLATES]: [mine] }), 200);
  assert.deepEqual((await t.bots()).templates.map((x) => x.name), ["组内周报"], "整份覆盖");
  // 插件切面: 这个群只留第一个并改名, 别的群不动; 多个插件各自改列表再交给 next
  const seen: string[] = [];
  const aspect = { plugin: "p", run: async (x: { uid: string; channel: string; templates: typeof DEFAULT_TEMPLATES }, next: (y?: typeof x) => Promise<{ templates: typeof DEFAULT_TEMPLATES }>) => (seen.push(`${x.uid}@${x.channel}`), next({ ...x, templates: x.templates.map((tp) => ({ ...tp, name: `插件·${tp.name}` })) })) };
  Object.assign(t.core, { l2a: { aspects: (p: string) => (p === "agent.connect.templates" ? [aspect] : []) } });
  assert.deepEqual((await t.bots()).templates.map((x) => x.name), ["插件·组内周报"]);
  assert.deepEqual(seen, [`${A}@${G1}`], "切面拿到打开弹窗的人与群");
  // 切面出错只让模板区报错: 在读与产品清单照常下发
  Object.assign(t.core, { l2a: { aspects: (p: string) => (p === "agent.connect.templates" ? [{ plugin: "p", run: async () => Promise.reject(new Error("插件读模板超时")) }] : []) } });
  const broken = await t.bots();
  assert.deepEqual([broken.templates, broken.templatesError, broken.featured], [[], "插件读模板超时", FEATURED_PRODUCTS]);
  assert.equal(await patch({ [SETTING_CONNECT_TEMPLATES]: null }), 200);
  Object.assign(t.core, { l2a: undefined });
  assert.deepEqual((await t.bots()).templates, DEFAULT_TEMPLATES, "删掉设置回到仓库自带的");
});

function fakeStorage() {
  const kv = new Map<string, unknown>();
  return { get: async (k: string) => kv.get(k), put: async (k: string, v: unknown) => void kv.set(k, v), delete: async (k: string) => kv.delete(k) } as unknown as DurableObjectStorage;
}

test("并发同名只成一个 (#592): 定时巡群两个同名请求同时发出, 另一个 409 AGENT_NAME_TAKEN", async () => {
  const t = setup();
  Object.assign(t.core, { registry: fakeRegistry() });
  oneWins(await Promise.all([pollAs(t, "早报"), pollAs(t, " 早报 ")]));
  assert.equal(t.core.chats.chat(G1)?.agents?.length, 1);
});

test("没接入的不占名 (#661): 两把同名外接令牌都能颁发, 先接入的叫原名, 后接入的显示加序号; 接入后再来同名 409", async () => {
  const t = setup();
  const raw = (uid: string, name: string) => call(t.core, CTX_GRANT_ROUTES, memberWho(uid), "POST", "/api/v1/ctx-grants", { scope: ROOM_G1, perms: ["read"], kind: "local", name });
  const [a, b] = await Promise.all([raw(A, "Hark"), raw(B, "hark")]);
  assert.deepEqual([a.status, b.status], [200, 200]);
  t.ctx.store.join(t.ctx.store.grant(b.body.grant.id)!, Date.now() - 2000);
  t.ctx.store.join(t.ctx.store.grant(a.body.grant.id)!, Date.now() - 1000);
  assert.deepEqual(Object.fromEntries((await t.bots()).bots.map((x) => [x.label, x.name])), { hark: "hark", Hark: "Hark 2" });
  assert.deepEqual(await grantAs(t, A, ROOM_G1, "HARK"), { status: 409, error: AGENT_NAME_TAKEN });
});

test("范围令牌与群里的 Agent 互拦重名 (#593): 项目令牌在读的群里, 群令牌与定时巡群同名 409, 反之亦然", async () => {
  const t = setup();
  Object.assign(t.core, { registry: fakeRegistry() });
  assert.equal((await grantAs(t, A, PROJECT_A, "Hark")).status, 200);
  assert.deepEqual(await grantAs(t, B, ROOM_G1, " hark"), { status: 409, error: AGENT_NAME_TAKEN }, "项目令牌在读本群, 群令牌同名");
  assert.deepEqual(await pollAs(t, "HARK"), { status: 409, error: AGENT_NAME_TAKEN }, "项目令牌在读本群, 定时巡群同名");
  assert.equal((await grantAs(t, B, ROOM_G1, "Codex")).status, 200);
  assert.deepEqual(await grantAs(t, A, PROJECT_A, "codex"), { status: 409, error: AGENT_NAME_TAKEN }, "范围内的群已有别人的同名群令牌");
  assert.equal((await pollAs(t, "早报")).status, 200);
  assert.deepEqual(await grantAs(t, A, PROJECT_A, "早报 "), { status: 409, error: AGENT_NAME_TAKEN }, "范围内的群已有同名定时巡群");
});

test("不覆盖本群的范围令牌同名不拦 (#593)", async () => {
  const t = setup();
  const G3 = "1003";
  t.projects.ensureProject({ ...proj, id: "j:b", name: "别组" });
  t.projects.place(G3, "j:b", 0);
  const room3 = { kind: "room", channel: G3 };
  assert.equal((await grantAs(t, B, room3, "Hark")).status, 200);
  assert.equal((await grantAs(t, A, PROJECT_A, "Hark")).status, 200, "群 3 不在项目 a 里");
  assert.equal((await grantAs(t, A, PROJECT_A, "Codex")).status, 200);
  assert.equal((await grantAs(t, B, room3, "Codex")).status, 200, "项目 a 的令牌不读群 3");
});
