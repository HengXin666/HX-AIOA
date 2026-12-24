import assert from "node:assert/strict";
import { test } from "node:test";
import { BOB, OWNER, hub, row } from "./sdk-fixture";

// 插件通用动作 (#1170): 清单 actions 声明, 内核一个口列出与执行, 经切点 plugin.action.run
const { ROOM, route } = await import("../src/core");
const { ACTION_ROUTES, actionsFor, runAction } = await import("../src/plugins/api-actions");
const { checkExtras, mcpToolNames } = await import("@hx-aioa/protocol");

const ID = "a.p";
const OTHER = "b.q";
const hits: string[] = [];
const routes = () => [
  route("GET", "/api/v1/ap/items/{repo}", ROOM, (c) => (hits.push(`GET ${c.params[0]} ${c.url.searchParams.get("state")}`), Response.json({ items: [1] }))),
  route("POST", "/api/v1/ap/items", ROOM, async (c) => (hits.push(`POST ${JSON.stringify(await c.req.json())}`), Response.json({ ok: true }, { status: 201 }))),
];
const actions = [
  { id: `${ID}.list`, title: "列", summary: "列出", ext: true, input: { type: "object", properties: { repo: { type: "string" }, state: { type: "string" } }, required: ["repo"] }, call: { method: "GET", path: "/api/v1/ap/items/{repo}" } },
  { id: `${ID}.add`, title: "加", write: true, ext: true, input: { type: "object", properties: { title: { type: "string" } } }, call: { method: "POST", path: "/api/v1/ap/items" } },
  { id: `${ID}.code`, title: "代码实现", input: { type: "object", properties: { n: { type: "integer" } } } },
  { id: `${ID}.evil`, title: "越界", call: { method: "POST", path: "/api/v1/plugins/x.y/install" } },
];
const defs = {
  [ID]: { id: ID, create: () => ({ base: 10 }), routes, actions: { code: (svc: { base: number }, uid: string, a: { n?: number }) => ({ uid, sum: svc.base + (a.n ?? 0) }) } },
  [OTHER]: { id: OTHER, create: () => null, aspects: { "plugin.action.run": async (_s: unknown, jp: { input: { action: string; args: Record<string, unknown> } }, next: (x?: unknown) => Promise<unknown>) => (jp.input.action === "list" ? next({ ...jp.input, args: { ...jp.input.args, state: "closed" } }) : next()) } },
};
const setup = (enable: Record<string, string[]> = { [OWNER]: [ID] }) => hub(defs, [row(ID, { contributes: { actions } }), row(OTHER)], enable).core;
const ctx = (core: unknown, who: unknown = { owner: true }, method = "GET", path = "/api/v1/plugin-actions", body?: unknown) => {
  const url = new URL(`http://x${path}`);
  const r = ACTION_ROUTES.find((x) => x.method === method && x.re.test(url.pathname))!;
  return { r, c: { core, who, url, params: r.re.exec(url.pathname)!.slice(1), req: new Request(url, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }) } as never };
};
const extKey = (ext: "read" | "write") => ({ owner: false, key: { id: "k", userId: OWNER, scopes: [], channels: ["c1"], ext } });
const agentKey = { owner: false, key: { id: "ag", userId: OWNER, scopes: ["events:read"], channels: ["c1"] } };

test("清单校验: actions 要 title, call 路径里的 {名字} 要在 input 里, 只能本服务端路径", () => {
  const m = (a: unknown) => checkExtras({ id: ID, api: "2", engines: { aioa: "^2" }, server: true, contributes: { actions: [a] } });
  assert.equal(m(actions[0]), null);
  assert.match(String(m({ id: `${ID}.x` })), /title/);
  assert.match(String(m({ id: `${ID}.x`, title: "x", call: { method: "GET", path: "/api/v1/a/{b}" } })), /\{b\}/);
  assert.match(String(m({ id: `${ID}.x`, title: "x", call: { method: "GET", path: "https://evil" } })), /api\/v1/);
  assert.match(String(m({ id: "z.z.x", title: "x" })), /开头/);
});

test("列出: 只列调用者账号启用的插件, 代码没实现又没写 call 的不列", () => {
  const core = setup();
  assert.deepEqual(actionsFor(ctx(core).c).map((a) => a.action), ["list", "add", "code", "evil"]);
  assert.deepEqual(actionsFor(ctx(setup({ [BOB]: [ID] })).c), [], "主人没启用就看不到");
  const noImpl = hub({ [ID]: { id: ID, create: () => null } }, [row(ID, { contributes: { actions: [actions[2]] } })], { [OWNER]: [ID] }).core;
  assert.deepEqual(actionsFor(ctx(noImpl).c), []);
});

test("云 Agent 的 key: 按所属账号列出并执行, 路径参数填进路径, 其余进查询串或正文, 切面能改入参", async () => {
  const core = setup({ [OWNER]: [ID, OTHER] });
  hits.length = 0;
  const { r, c } = ctx(core, agentKey, "POST", `/api/v1/plugin-actions/${ID}/list`, { repo: "o/n", state: "open" });
  const res = await r.handler(c);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { items: [1] });
  const add = ctx(core, agentKey, "POST", `/api/v1/plugin-actions/${ID}/add`, { title: "t" });
  assert.equal((await add.r.handler(add.c)).status, 201, "回包状态原样带回");
  assert.deepEqual(hits, ["GET o%2Fn closed", 'POST {"title":"t"}']);
  assert.deepEqual((await runAction(ctx(core, agentKey).c, ID, "code", { n: 5 })).body, { uid: OWNER, sum: 15 });
});

test("只代调插件自己登记的路由; 缺路径参数 400; 没有的动作 404", async () => {
  const core = setup();
  await assert.rejects(runAction(ctx(core).c, ID, "evil", {}), (e: { status: number }) => e.status === 404);
  await assert.rejects(runAction(ctx(core).c, ID, "list", {}), (e: { status: number }) => e.status === 400);
  await assert.rejects(runAction(ctx(core).c, ID, "nope", {}), (e: { status: number }) => e.status === 404);
});

test("外部接入 key: 只见标了 ext 的动作, 只读的再去掉写动作, 硬调写动作 403", async () => {
  const core = setup();
  assert.deepEqual(actionsFor(ctx(core, extKey("write")).c).map((a) => a.action), ["list", "add"]);
  assert.deepEqual(actionsFor(ctx(core, extKey("read")).c).map((a) => a.action), ["list"]);
  await assert.rejects(runAction(ctx(core, extKey("read")).c, ID, "add", { title: "t" }), (e: { status: number }) => e.status === 403);
  await assert.rejects(runAction(ctx(core, extKey("write")).c, ID, "code", {}), (e: { status: number }) => e.status === 404);
});

test("MCP 工具名: 短名唯一时直接用, 撞名加插件名", () => {
  const a = (plugin: string, action: string) => ({ plugin, name: `${plugin}.${action}`, action, title: action, write: false, input: { type: "object" as const, properties: {} } });
  assert.deepEqual(mcpToolNames([a("x.todo", "list_todos"), a("x.bgm", "status"), a("x.gh", "status")]), ["list_todos", "bgm_status", "gh_status"]);
});

test("官方插件: 不写 call 的动作代码都实现了, call 都落在插件自己登记的路由上", async () => {
  const { SERVER_PLUGINS } = await import("../src/plugins/registry");
  const { actionName } = await import("@hx-aioa/protocol");
  let n = 0;
  for (const [id, d] of Object.entries(SERVER_PLUGINS) as [string, Record<string, any>][]) {
    const own = (d.routes?.({}) ?? []) as { method: string; path: string }[];
    for (const a of (d.manifest?.contributes?.actions ?? []) as { id: string; call?: { method: string; path: string } }[]) {
      n += 1;
      if (!a.call) assert.ok(d.actions?.[actionName(id, a.id)], `${a.id} 没写 call 也没有代码实现`);
      else assert.ok(own.some((r) => r.method === a.call!.method && r.path === a.call!.path), `${a.id} 的 ${a.call.method} ${a.call.path} 不是 ${id} 登记的路由`);
    }
  }
  assert.ok(n >= 5);
});

test("外接令牌 (ctx): 按颁发人账号列出, 只列与执行只读动作, 写动作 403, 没有 read 也 403", async () => {
  const { ctxActions, ctxActionRun, ctxWho } = await import("../src/ctx/plugin-actions");
  const core = setup({ [OWNER]: [ID, OTHER] });
  const grant = { id: "ctx_1", name: "t", uid: OWNER, kind: "agent", scope: { kind: "room", channel: "c1" }, perms: ["read"] } as never;
  const creq = (method: string, path: string, body?: unknown, g = grant) => {
    const url = new URL(`http://x${path}`);
    const m = /^\/api\/v1\/ctx\/plugin-actions\/([^/]+)\/([^/]+)$/.exec(url.pathname);
    return { core, url, params: m ? m.slice(1) : [], grant: g, req: new Request(url, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }) } as never;
  };
  assert.deepEqual((ctxWho(grant) as { key: { channels: string[]; scopes: string[] } }).key.channels, ["c1"]);
  const list = (await (await ctxActions(creq("GET", "/api/v1/ctx/plugin-actions"))).json()) as { actions: { action: string; write: boolean }[] };
  assert.deepEqual(list.actions.map((a) => a.action), ["list", "code", "evil"], "写动作不列");
  hits.length = 0;
  const ok = await ctxActionRun(creq("POST", `/api/v1/ctx/plugin-actions/${ID}/list`, { repo: "on" }));
  assert.equal(ok.status, 200);
  assert.deepEqual(hits, ["GET on closed"], "切面照常生效");
  await assert.rejects(ctxActionRun(creq("POST", `/api/v1/ctx/plugin-actions/${ID}/add`, { title: "t" })), (e: { status?: number }) => e.status === 403);
  const noRead = { ...(grant as object), perms: ["send"] } as never;
  assert.throws(() => ctxActions(creq("GET", "/api/v1/ctx/plugin-actions", undefined, noRead)), (e: { status?: number }) => e.status === 403);
});

test("官方内置插件随部署升快照: 版本更新且权限不变才换, 第三方源, 私有, 开发, 权限变了都不动", async () => {
  const { refreshBuiltins } = await import("../src/plugins/builtins");
  const todo = (await import("../../plugins/hengxin666.todo/plugin.json", { with: { type: "json" } })).default as { id: string; permissions?: string[] };
  const puts: { meta: { id: string; version: string } }[] = [];
  const store = { putAllow: (r: never) => puts.push(r) } as never;
  const old = (meta: Record<string, unknown>, permissions = todo.permissions) => ({ meta: { id: todo.id, version: "0.0.1", name: "t", by: "x", at: 0, ...meta }, manifest: { ...todo, version: "0.0.1", permissions }, prompt: "" }) as never;
  assert.equal(refreshBuiltins(store, [old({})], 5), true);
  assert.equal(puts[0]!.meta.version, (todo as unknown as { version: string }).version);
  puts.length = 0;
  for (const m of [{ source: "s" }, { private: true }, { dev: true }]) assert.equal(refreshBuiltins(store, [old(m)]), false);
  assert.equal(refreshBuiltins(store, [old({}, [...(todo.permissions ?? []), "core.net"])]), false, "权限变了等管理员");
  assert.equal(refreshBuiltins(store, [old({ version: "99.0.0" })]), false, "白名单更新就不动");
  assert.equal(puts.length, 0);
});
