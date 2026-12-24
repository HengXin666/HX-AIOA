import assert from "node:assert/strict";
import { test } from "node:test";
import type { CtxGrant, CtxPerm, Project } from "@hx-aioa/protocol";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { scopeWithin } from "../src/ctx/children";
import { handleCtx } from "../src/ctx/route";
import { CtxService } from "../src/ctx/service";
import { BASE, OWNER_UID, call, chatCore, memberWho } from "./chat-core";

// #1241: 接入人用自己的令牌 (要 register) 改它接进来的子接入; 不能改自己, 放权不超过自己, 只管自己接进来的
const WS = "w:team";
const ISSUER = "u_in";
const proj = (id: string): Project => ({ id, workspace: WS, name: id, access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });

function setup() {
  const t = chatCore([ISSUER]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) } });
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.joinWorkspace(WS, ISSUER, "member");
  t.projects.ensureProject(proj("j:a"));
  t.projects.ensureProject(proj("j:b"));
  t.projects.place("1001", "j:a", 0);
  t.projects.place("1002", "j:b", 0);
  const api = (method: string, path: string, body?: unknown) => call(t.core, CTX_GRANT_ROUTES, memberWho(ISSUER), method, path, body).catch((e) => ({ status: e.status as number, body: {} as Record<string, unknown> }));
  const agent = async (token: string, method: string, path: string, body?: unknown) => {
    const url = new URL(BASE + "/api/v1/ctx" + path);
    const res = await handleCtx(t.core, new Request(url, { method, headers: { Authorization: `Bearer ${token}` }, ...(body ? { body: JSON.stringify(body) } : {}) }), url);
    const text = await res.text();
    return { status: res.status, body: (text && (res.headers.get("Content-Type") ?? "").includes("json") ? JSON.parse(text) : null) as Record<string, any> };
  };
  let n = 0;
  const issue = async (perms: CtxPerm[], scope: unknown = { kind: "project", id: "j:a" }) => {
    const r = await api("POST", "/api/v1/ctx-grants", { kind: "local", name: `P${++n}`, scope, perms });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return { id: (r.body.grant as CtxGrant).id, token: r.body.token as string };
  };
  const child = async (parentToken: string, name = `C${++n}`) => {
    const r = await agent(parentToken, "POST", "/register", { name });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return { id: r.body.grant.id as string, token: r.body.token as string };
  };
  return { t, ctx, agent, issue, child };
}

test("接入人改自己接进来的子接入: 改名, 勾 provision, 改范围都生效, 令牌不换, 审计记一条", async () => {
  const s = setup();
  const parent = await s.issue(["read", "send", "register", "provision"], { kind: "workspace", id: WS });
  const kid = await s.child(parent.token);
  const prefix = s.ctx.store.grant(kid.id)!.prefix;
  assert.ok(!s.ctx.store.grant(kid.id)!.perms.includes("provision"), "子接入默认不继承 provision");
  const r = await s.agent(parent.token, "PATCH", `/grants/${kid.id}`, { name: "临时-改名", perms: ["read", "send", "provision"], scope: { kind: "project", id: "j:a" } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const g = s.ctx.store.grant(kid.id)!;
  assert.equal(g.name, "临时-改名");
  assert.deepEqual(g.perms, ["read", "send", "provision"]);
  assert.deepEqual(g.scope, { kind: "project", id: "j:a" });
  assert.equal(g.prefix, prefix, "没换密钥");
  assert.equal(g.permsLog?.length, 1);
  const me = await s.agent(kid.token, "GET", "/me");
  assert.equal(me.status, 200, "子令牌照用");
  const ls = await s.agent(parent.token, "GET", "/grants");
  assert.deepEqual(ls.body.grants.map((x: CtxGrant) => x.id), [kid.id]);
});

test("不能改自己: 带 register 也 403, 权限范围不变", async () => {
  const s = setup();
  const parent = await s.issue(["read", "send", "register"]);
  const r = await s.agent(parent.token, "PATCH", `/grants/${parent.id}`, { perms: ["read", "send", "register", "provision"] });
  assert.equal(r.status, 403);
  assert.deepEqual(s.ctx.store.grant(parent.id)!.perms, ["read", "send", "register"]);
});

test("放权不超过自己: 子接入要自己没有的权限 403", async () => {
  const s = setup();
  const parent = await s.issue(["read", "send", "register"]);
  const kid = await s.child(parent.token);
  assert.equal((await s.agent(parent.token, "PATCH", `/grants/${kid.id}`, { perms: ["read", "send", "provision"] })).status, 403);
  assert.equal((await s.agent(parent.token, "PATCH", `/grants/${kid.id}`, { perms: ["read", "dispatch"] })).status, 403);
  assert.ok(!s.ctx.store.grant(kid.id)!.perms.includes("provision"));
});

test("范围不超过自己: 父令牌是项目 j:a, 子接入改到 j:b 或整个工作区 403, 改到 j:a 里的群可以", async () => {
  const s = setup();
  const parent = await s.issue(["read", "send", "register"]);
  const kid = await s.child(parent.token);
  assert.equal((await s.agent(parent.token, "PATCH", `/grants/${kid.id}`, { scope: { kind: "project", id: "j:b" } })).status, 403);
  assert.equal((await s.agent(parent.token, "PATCH", `/grants/${kid.id}`, { scope: { kind: "workspace", id: WS } })).status, 403);
  assert.equal((await s.agent(parent.token, "PATCH", `/grants/${kid.id}`, { scope: { kind: "room", channel: "1002" } })).status, 403);
  const ok = await s.agent(parent.token, "PATCH", `/grants/${kid.id}`, { scope: { kind: "room", channel: "1001" } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
});

test("只管自己接进来的: 别的令牌的子接入 404; 子接入改兄弟或父令牌都不行; 没 register 403", async () => {
  const s = setup();
  const a = await s.issue(["read", "send", "register"]);
  const b = await s.issue(["read", "send", "register"]);
  const kidA = await s.child(a.token);
  const kidB = await s.child(b.token);
  assert.equal((await s.agent(a.token, "PATCH", `/grants/${kidB.id}`, { name: "抢" })).status, 404);
  assert.equal((await s.agent(a.token, "PATCH", `/grants/${b.id}`, { name: "抢" })).status, 404);
  assert.equal((await s.agent(kidA.token, "PATCH", `/grants/${a.id}`, { perms: ["read"] })).status, 404, "子接入改不了父令牌");
  assert.equal((await s.agent(kidA.token, "GET", "/grants")).status, 403, "子接入没有 register");
  const plain = await s.issue(["read", "send"]);
  assert.equal((await s.agent(plain.token, "GET", "/grants")).status, 403);
  assert.equal(s.ctx.store.grant(kidB.id)!.name.startsWith("C"), true);
});

test("只收名字, 范围, 权限: 别的键 400", async () => {
  const s = setup();
  const parent = await s.issue(["read", "send", "register"]);
  const kid = await s.child(parent.token);
  assert.equal((await s.agent(parent.token, "PATCH", `/grants/${kid.id}`, { archive: false })).status, 400);
  assert.equal((await s.agent(parent.token, "PATCH", `/grants/${kid.id}`, {})).status, 400);
  assert.equal((await s.agent(parent.token, "PATCH", `/grants/${kid.id}`, { perms: [] })).status, 400);
});

test("范围包含: 议题范围只能原样给, 工作区包含其项目与域, 项目不包含工作区", () => {
  const s = setup();
  const core = s.t.core;
  assert.ok(scopeWithin(core, { kind: "project", id: "j:a" }, { kind: "workspace", id: WS }));
  assert.ok(!scopeWithin(core, { kind: "workspace", id: WS }, { kind: "project", id: "j:a" }));
  assert.ok(scopeWithin(core, { kind: "room", channel: "1001", topic: 3 }, { kind: "room", channel: "1001", topic: 3 }));
  assert.ok(!scopeWithin(core, { kind: "room", channel: "1001" }, { kind: "room", channel: "1001", topic: 3 }));
  assert.ok(scopeWithin(core, { kind: "room", channel: "1001" }, { kind: "project", id: "j:a" }));
});
