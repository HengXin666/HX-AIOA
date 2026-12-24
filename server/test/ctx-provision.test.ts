import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_PROVISION_STEPS, parseCtxProvision, type CtxGrant, type CtxPerm, type Project } from "@hx-aioa/protocol";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { grantScope } from "../src/ctx/grant-points";
import { handleCtx } from "../src/ctx/route";
import { CtxService } from "../src/ctx/service";
import { provisionSteps } from "../src/ctx/workspaces";
import { BASE, OWNER_UID, call, chatCore, memberWho } from "./chat-core";

// #1212: 在线改范围, provision 权限与开通工作区的内核部分 (hxoa / gh 切面另测)
const WS = "w:team";
const OTHER = "w:other";
const G1 = "1001";
const ISSUER = "u_in";
const PEER = "u_two";
const proj = (id: string, ws = WS): Project => ({ id, workspace: ws, name: id, access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });

function setup() {
  const t = chatCore([ISSUER, PEER]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) } });
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.ensureWorkspace({ id: OTHER, name: "别处", createProject: "anyone", builtin: false, ord: 2 });
  for (const u of [ISSUER, PEER]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.joinWorkspace(OTHER, PEER, "member");
  t.projects.ensureProject(proj("j:a"));
  t.projects.ensureProject(proj("j:z", OTHER));
  t.projects.place(G1, "j:a", 0);
  const api = (uid: string, method: string, path: string, body?: unknown) =>
    call(t.core, CTX_GRANT_ROUTES, memberWho(uid), method, path, body).catch((e) => ({ status: e.status as number, body: {} as Record<string, unknown> }));
  const agent = async (token: string, method: string, path: string, body?: unknown) => {
    const url = new URL(BASE + "/api/v1/ctx" + path);
    const res = await handleCtx(t.core, new Request(url, { method, headers: { Authorization: `Bearer ${token}` }, ...(body ? { body: JSON.stringify(body) } : {}) }), url);
    const text = await res.text();
    return { status: res.status, body: (text && (res.headers.get("Content-Type") ?? "").includes("json") ? JSON.parse(text) : null) as Record<string, any> };
  };
  let n = 0;
  const issue = async (perms: CtxPerm[]) => {
    const r = await api(ISSUER, "POST", "/api/v1/ctx-grants", { kind: "local", name: `A${++n}`, scope: { kind: "project", id: "j:a" }, perms });
    assert.equal(r.status, 200);
    return { id: (r.body.grant as CtxGrant).id, token: r.body.token as string };
  };
  return { t, ctx, api, agent, issue };
}

test("颁发人在线改范围: 令牌不换, 放大到本工作区; 别人改不了, 看不到的范围 403", async () => {
  const s = setup();
  const { id, token } = await s.issue(["read"]);
  const prefix = s.ctx.store.grant(id)!.prefix;
  const up = await s.api(ISSUER, "PATCH", `/api/v1/ctx-grants/${id}`, { scope: { kind: "workspace", id: WS } });
  assert.equal(up.status, 200);
  assert.deepEqual((up.body.grant as CtxGrant).scope, { kind: "workspace", id: WS });
  assert.deepEqual((await s.agent(token, "GET", "/me")).body.scope?.kind ?? s.ctx.store.grant(id)!.scope.kind, "workspace");
  assert.equal(s.ctx.store.grant(id)!.prefix, prefix, "没换密钥");
  assert.equal((await s.api(PEER, "PATCH", `/api/v1/ctx-grants/${id}`, { scope: { kind: "workspace", id: OTHER } })).status, 404, "别人改不了");
  assert.equal((await s.api(ISSUER, "PATCH", `/api/v1/ctx-grants/${id}`, { scope: { kind: "workspace", id: OTHER } })).status, 403, "颁发人看不到的工作区");
  assert.equal((await s.api(ISSUER, "PATCH", `/api/v1/ctx-grants/${id}`, { scope: { kind: "project", id: "x" } })).status, 400, "形状不对");
  assert.deepEqual(s.ctx.store.grant(id)!.scope, { kind: "workspace", id: WS });
});

test("Agent 不能经自己的令牌改权限或范围", async () => {
  const s = setup();
  const { id, token } = await s.issue(["read", "send", "provision"]);
  for (const path of [`/grants/${id}`, `/ctx-grants/${id}`]) assert.notEqual((await s.agent(token, "PATCH", path, { perms: ["read", "send", "dispatch"] })).status, 200);
  assert.deepEqual(s.ctx.store.grant(id)!.perms, ["read", "send", "provision"]);
});

test("provision: 没有权限 403; 入参不对 400; 没有 hxoa 插件时五项如实标未配", async () => {
  const s = setup();
  const none = await s.issue(["read"]);
  assert.equal((await s.agent(none.token, "POST", "/workspaces", { name: "HX-CTF" })).status, 403);
  const { token } = await s.issue(["read", "provision"]);
  assert.equal((await s.agent(token, "POST", "/workspaces", { name: "../etc" })).status, 400);
  assert.equal((await s.agent(token, "POST", "/workspaces", { name: "HX-CTF", repo: "not a repo" })).status, 400);
  const r = await s.agent(token, "POST", "/workspaces", { name: "HX-CTF", repo: "HengXin666/HX-CTF", project: "j:a" });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.steps.map((x: { id: string }) => x.id), CTX_PROVISION_STEPS);
  assert.ok(r.body.steps.every((x: { ok: boolean }) => !x.ok), "什么都没配成就全标未配");
});

test("Hark 这类收窄时保留 provision, 子令牌之类的收窄不影响", async () => {
  const s = setup();
  const out = await grantScope(s.t.core, { uid: ISSUER, kind: "cloud-user", product: "hark", perms: ["read", "listen", "send", "provision"], workspace: false });
  assert.deepEqual(out.perms, ["read", "send", "provision"]);
});

test("核验项补齐: 不需要的跳过, 缺的标未配, 顺序固定", () => {
  const steps = provisionSteps({ name: "x", steps: [{ id: "login", ok: true, note: "l" }, { id: "workspace", ok: true, note: "w" }] }, { repo: false, project: false });
  assert.deepEqual(steps.map((x) => [x.id, x.ok, !!x.skipped]), [["workspace", true, false], ["grant", false, false], ["mapping", true, true], ["github", true, true], ["login", true, false]]);
});

test("开通入参解析: 去掉 GitHub 前缀与 .git, 名字只许安全字符", () => {
  assert.deepEqual(parseCtxProvision({ name: "HXLoli-Blog", repo: "https://github.com/HengXin666/HXLoli.git", near: "HX-AIOA" }), { name: "HXLoli-Blog", near: "HX-AIOA", repo: "HengXin666/HXLoli" });
  for (const name of ["", "a/b", ".x", "a b", "x".repeat(65)]) assert.equal(typeof parseCtxProvision({ name }), "string", name);
});
