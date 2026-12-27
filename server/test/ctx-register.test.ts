import assert from "node:assert/strict";
import { test } from "node:test";
import { HANDOFF_MAX, PATH_CTX_GRANT_RESET, PATH_CTX_HANDOFF, PATH_CTX_REGISTER, agentGroupHead, agentGroups, type CtxGrant, type CtxGrantTarget, type CtxHandoff, type CtxPerm, type CtxRegistered } from "@hx-aioa/protocol";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { handoffGet, handoffPut, register } from "../src/ctx/register";
import { CtxService } from "../src/ctx/service";
import { ApiFail } from "../src/http";
import { call, chatCore, memberWho } from "./chat-core";

// #877: 带 register 权限的外接令牌一次调用给云 Agent 自助接入 (子令牌权限不沿链扩散, 不出父令牌范围), 分组记在子令牌上; 交接包按令牌 id 存, 重置 (#811) 时拼进接入语
const G1 = "1001";
const G2 = "1002";
const ISSUER = "u_in";
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
type Sent = { text: string };

type Posted = { input: { channel?: string; topic?: number; data: { title?: string } }; source: { id: string; name: string } };
type Aspect = { plugin: string; run: (x: never, next: () => Promise<unknown>) => Promise<unknown> };

function setup(notice?: Aspect) {
  const t = chatCore([ISSUER]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const sent: Sent[] = [];
  const posted: Posted[] = [];
  const gateway = { plugin: "test", run: async (x: Sent & { accountId?: string }) => (sent.push(x), { accountId: x.accountId, projectId: "p2" }) };
  const aspects = (p: string) => (p === "agent.session.send" ? [gateway] : p === "agent.register.notice" && notice ? [notice] : []);
  // 群里说的话在管线入口截下 (agentSays 走 pipeline.fromInput)
  const pipeline = { fromInput: async (input: Posted["input"], meta: { source: Posted["source"] }) => void posted.push({ input, source: meta.source }) };
  Object.assign(t.core, { ctx, pipeline, config: { settings: async () => ({}) }, l2a: { aspects } });
  const grant = async (perms: CtxPerm[], target?: CtxGrantTarget): Promise<CtxGrant> => {
    const r = await ctx.store.issue(ISSUER, { kind: "local", name: "接人员", scope: { kind: "room", channel: G1 }, perms, mention: { mode: "all" }, ttlMs: 86_400_000 });
    if (target) ctx.store.update({ ...ctx.store.grant(r.grant.id)!, kind: "cloud-user", product: "hark", perms, target });
    return ctx.store.grant(r.grant.id)!;
  };
  const req = (g: CtxGrant, method: string, path: string, body?: unknown) => {
    const url = new URL(`https://aioa.example.com${path}`);
    return { core: t.core, grant: g, url, params: [], req: new Request(url, { method, ...(body ? { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } } : {}) }) } as never;
  };
  const reset = (id: string) => call(t.core, CTX_GRANT_ROUTES, memberWho(ISSUER), "POST", PATH_CTX_GRANT_RESET.replace("{id}", id));
  return { ctx, sent, posted, grant, req, reset, rooms: t.rooms };
}

const status = (e: unknown) => (e instanceof ApiFail ? e.status : 0);
const read = async <T>(r: Response): Promise<T> => (await r.json()) as T;

test("自助接入: 父令牌有 register 才放行; 子令牌是用户触发的云 Agent, 权限去掉 register 与 dispatch, 分组按自报, 记父令牌", async () => {
  const t = setup();
  const none = await t.grant(["read", "listen", "send"]);
  assert.equal(await register(t.req(none, "POST", PATH_CTX_REGISTER, { name: "写手" })).catch(status), 403);
  const parent = await t.grant(["read", "listen", "send", "dispatch", "register"]);
  const out = await read<CtxRegistered>(await register(t.req(parent, "POST", PATH_CTX_REGISTER, { name: "写手", purpose: " 写文档 ", project: "HX-AIOA", account: "hark-02" })));
  assert.match(out.token, /^hxc_/);
  assert.equal(out.grant.kind, "cloud-user");
  assert.equal(out.grant.uid, ISSUER, "颁发人沿用父令牌的");
  assert.deepEqual(out.grant.perms, ["read", "listen", "send"]);
  assert.deepEqual(out.grant.scope, { kind: "room", channel: G1 });
  assert.deepEqual(out.group, { project: "HX-AIOA", purpose: "写文档", account: "hark-02" });
  assert.ok(out.grant.expires <= parent.expires, "不比父令牌活得久");
  const saved = t.ctx.store.grant(out.grant.id)!;
  assert.deepEqual(saved.group, out.group);
  assert.equal(saved.parent, parent.id);
  assert.equal((await t.ctx.store.bySecret(out.token, null))?.id, out.grant.id, "子令牌能用");
});

test("自助接入: 出了父令牌的群 403, 没报的分组字段有兜底", async () => {
  const t = setup();
  const parent = await t.grant(["read", "send", "register"]);
  assert.equal(await register(t.req(parent, "POST", PATH_CTX_REGISTER, { name: "越界", room: G2 })).catch(status), 403);
  const a = await read<CtxRegistered>(await register(t.req(parent, "POST", PATH_CTX_REGISTER, { name: "甲", room: G1 })));
  assert.deepEqual(a.grant.scope, { kind: "room", channel: G1 });
  assert.equal(a.group.account, "未注明");
  assert.ok(a.group.project.length > 0, "没报项目用范围名");
});

test("自助接入: 本群已接入的 Agent 重名 409 (只有接入了的占名, #661), 不发子令牌", async () => {
  const t = setup();
  t.rooms.add(G1, ISSUER, "member");
  const parent = await t.grant(["read", "send", "register"]);
  const a = await read<CtxRegistered>(await register(t.req(parent, "POST", PATH_CTX_REGISTER, { name: "写手" })));
  t.ctx.store.join(t.ctx.store.grant(a.grant.id)!);
  const before = t.ctx.store.live(Date.now()).length;
  assert.equal(await register(t.req(parent, "POST", PATH_CTX_REGISTER, { name: "写手" })).catch(status), 409);
  assert.equal(await register(t.req(parent, "POST", PATH_CTX_REGISTER, { name: " 写手 " })).catch(status), 409, "去空白后同名也算");
  assert.equal(t.ctx.store.live(Date.now()).length, before, "重名不落库");
  assert.equal((await read<CtxRegistered>(await register(t.req(parent, "POST", PATH_CTX_REGISTER, { name: "写手 2" })))).grant.name, "写手 2");
});

test("自助接入后在目标群以子 Agent 身份说一句 (切点 agent.register.notice 的 core): 谁接的, 归入哪一组", async () => {
  const t = setup();
  const parent = await t.grant(["read", "listen", "send", "register"]);
  const out = await read<CtxRegistered>(await register(t.req(parent, "POST", PATH_CTX_REGISTER, { name: "写手", purpose: "写代码", project: "HX-AIOA", account: "主账号" })));
  assert.equal(t.posted.length, 1);
  const [p] = t.posted;
  assert.equal(p!.input.channel, G1);
  assert.equal(p!.input.data.title, "写手 经 接人员 自助接入了本群, 归入 HX-AIOA · 写代码 · 主账号");
  assert.equal(p!.source.id, `ctx:${out.grant.id}`, "以子 Agent 的身份说, 点头像即它的资料");
});

test("切点 agent.register.notice: 插件静默时不发, 改文案时发改过的; 切面出错不挡接入", async () => {
  const quiet = setup({ plugin: "q", run: async () => ({ skip: true }) });
  const p1 = await quiet.grant(["read", "send", "register"]);
  assert.equal((await register(quiet.req(p1, "POST", PATH_CTX_REGISTER, { name: "甲" }))).status, 200);
  assert.equal(quiet.posted.length, 0);
  const custom = setup({ plugin: "c", run: (async (x: { child: CtxGrant }, next: () => Promise<{ text?: string }>) => ({ text: `${(await next()).text} (${x.child.name} 已登记)` })) as never });
  const p2 = await custom.grant(["read", "send", "register"]);
  await register(custom.req(p2, "POST", PATH_CTX_REGISTER, { name: "乙" }));
  assert.match(custom.posted[0]!.input.data.title ?? "", /^乙 经 接人员 自助接入了本群, 归入 .+ \(乙 已登记\)$/);
  const boom = setup({ plugin: "b", run: async () => Promise.reject(new Error("坏了")) });
  const p3 = await boom.grant(["read", "send", "register"]);
  assert.equal((await register(boom.req(p3, "POST", PATH_CTX_REGISTER, { name: "丙" }))).status, 200);
  assert.equal(boom.posted.length, 0);
});

test("交接包: 只合并给了的段, 超长拒收; 重置时整段拼进新对话的接入语, 不改令牌 id", async () => {
  const t = setup();
  const g = await t.grant(["read"], TARGET);
  assert.deepEqual(await read<CtxHandoff>(await handoffGet(t.req(g, "GET", PATH_CTX_HANDOFF))), { progress: "", conclusions: "", todos: "", memory: "", updated: 0 });
  await handoffPut(t.req(g, "PUT", PATH_CTX_HANDOFF, { progress: "做到第 3 步: 接口写完", todos: "补单测" }));
  const h = await read<CtxHandoff>(await handoffPut(t.req(g, "PUT", PATH_CTX_HANDOFF, { conclusions: "分组按项目 · 用途 · 账号" })));
  assert.equal(h.progress, "做到第 3 步: 接口写完", "没给的段保留");
  assert.equal(h.conclusions, "分组按项目 · 用途 · 账号");
  assert.equal(await handoffPut(t.req(g, "PUT", PATH_CTX_HANDOFF, { memory: "x".repeat(HANDOFF_MAX) })).catch(status), 400);
  assert.equal(await handoffPut(t.req(g, "PUT", PATH_CTX_HANDOFF, { nope: "x" })).catch(status), 400);
  const r = await t.reset(g.id);
  assert.equal(r.status, 200);
  const text = t.sent.at(-1)!.text;
  assert.match(text, /交接包/);
  assert.match(text, /做到第 3 步: 接口写完/);
  assert.match(text, /分组按项目 · 用途 · 账号/);
  assert.match(text, /补单测/);
  assert.equal((r.body as { grant: CtxGrant }).grant.id, g.id);
});

test("分组 (切点 ui.chat.agents.group 的 core): 有分组时未分组的收进最后一组 \"未分组 (N)\"; 组头只写区分得开的最短前缀, 缺的段省略; 只有一组且没有未分组时不加组头", () => {
  const g = (project: string, purpose = "写", account = "a") => ({ project, purpose, account });
  const rows = [{ n: 1, g: g("A") }, { n: 2 }, { n: 3, g: g("B", "评审", "未注明") }, { n: 4, g: g("A") }, { n: 5, g: g("A", "测") }];
  const out = agentGroups(rows, (r) => r.g);
  assert.deepEqual(out.groups.map((b) => [agentGroupHead(b), b.more, b.items.map((r) => r.n)]), [["A · 写 (2)", "a", [1, 4]], ["B (1)", "评审", [3]], ["A · 测 (1)", "a", [5]], ["未分组 (1)", "", [2]]]);
  assert.equal(out.rest.length, 0);
  assert.equal(agentGroupHead(agentGroups([rows[0]!], (r) => r.g, 2).groups.at(-1)!), "未分组 (2)", "列表外另画的未分组计进数目");
  const one = agentGroups([rows[0]!, rows[3]!], (r) => r.g);
  assert.deepEqual([one.groups.length, one.rest.length], [0, 2]);
  assert.deepEqual(agentGroups([{ n: 1 }], () => undefined).rest.length, 1);
});
