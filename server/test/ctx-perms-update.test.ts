import assert from "node:assert/strict";
import { test } from "node:test";
import { CLI_VERSION, CTX_PERMS_LOG_MAX, type CtxGrant, type CtxPerm, type Project } from "@hx-aioa/protocol";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { handleCtx } from "../src/ctx/route";
import { CtxService } from "../src/ctx/service";
import { BASE, OWNER_UID, call, chatCore, memberWho } from "./chat-core";

const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const PEER = "u_two";
const proj = (id: string): Project => ({ id, workspace: WS, name: id, access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });

function setup() {
  const t = chatCore([ISSUER, PEER]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) } });
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of [ISSUER, PEER]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj("j:a"));
  t.projects.place(G1, "j:a", 0);
  const api = (uid: string, method: string, path: string, body?: unknown) =>
    call(t.core, CTX_GRANT_ROUTES, memberWho(uid), method, path, body).catch((e) => ({ status: e.status as number, body: {} as Record<string, unknown> }));
  const agent = async (token: string, method: string, path: string, body?: unknown) => {
    const url = new URL(BASE + "/api/v1/ctx" + path);
    const res = await handleCtx(t.core, new Request(url, { method, headers: { Authorization: `Bearer ${token}` }, ...(body ? { body: JSON.stringify(body) } : {}) }), url);
    const text = await res.text();
    return { status: res.status, body: (text && (res.headers.get("Content-Type") ?? "").includes("json") ? JSON.parse(text) : null) as Record<string, any> };
  };
  const issue = async (perms: CtxPerm[]) => {
    const r = await api(ISSUER, "POST", "/api/v1/ctx-grants", { kind: "local", name: "A", scope: { kind: "project", id: "j:a" }, perms });
    assert.equal(r.status, 200);
    return { id: (r.body.grant as CtxGrant).id, token: r.body.token as string };
  };
  const setPerms = (uid: string, id: string, perms: unknown) => api(uid, "PATCH", `/api/v1/ctx-grants/${id}`, { perms });
  return { ctx, api, agent, issue, setPerms };
}

test("颁发人在线改权限: 不换令牌, 下一次请求就按新权限, 降权立刻 403", async () => {
  const t = setup();
  const { id, token } = await t.issue(["read", "listen", "send"]);
  const prefix = t.ctx.store.grant(id)!.prefix;
  const down = await t.setPerms(ISSUER, id, ["read", "listen"]);
  assert.equal(down.status, 200);
  assert.deepEqual((down.body.grant as CtxGrant).perms, ["read", "listen"]);
  assert.equal((await t.agent(token, "POST", "/send", { text: "hi" })).status, 403, "降权后发消息立刻 403");
  const me = await t.agent(token, "GET", "/me");
  assert.equal(me.status, 200, "同一把令牌仍可用");
  assert.deepEqual(me.body.perms, ["read", "listen"]);
  assert.equal(me.body.cli, CLI_VERSION, "ctx/me 带钉死的命令行版本, 外接令牌 Agent 的 update 照它装 (#973)");
  const up = await t.setPerms(ISSUER, id, ["send", "read", "listen", "dispatch"]);
  assert.equal(up.status, 200);
  assert.deepEqual((await t.agent(token, "GET", "/me")).body.perms, ["read", "listen", "send", "dispatch"], "按 CTX_PERMS 顺序存");
  assert.equal(t.ctx.store.grant(id)!.prefix, prefix, "没换密钥");
});

test("只有颁发人能改权限; 非法组合 400", async () => {
  const t = setup();
  const { id } = await t.issue(["read"]);
  assert.equal((await t.setPerms(PEER, id, ["read", "send"])).status, 404);
  for (const bad of [[], ["x"], ["read", "x"], ["read", "read"], "read", null]) assert.equal((await t.setPerms(ISSUER, id, bad)).status, 400, JSON.stringify(bad));
  assert.deepEqual(t.ctx.store.grant(id)!.perms, ["read"]);
  assert.equal(t.ctx.store.grant(id)!.permsLog, undefined);
});

test("审计: 有变化才记, 谁何时从什么改成什么, 只留最近若干条", async () => {
  const t = setup();
  const { id } = await t.issue(["read"]);
  const before = Date.now();
  await t.setPerms(ISSUER, id, ["read", "send"]);
  await t.setPerms(ISSUER, id, ["send", "read"]);
  const log = t.ctx.store.grant(id)!.permsLog!;
  assert.equal(log.length, 1, "同一组权限不再记");
  assert.equal(log[0]!.by, ISSUER);
  assert.ok(log[0]!.at >= before);
  assert.deepEqual([log[0]!.from, log[0]!.to], [["read"], ["read", "send"]]);
  const list = await t.api(ISSUER, "GET", "/api/v1/ctx-grants");
  assert.deepEqual((list.body.grants as CtxGrant[]).find((g) => g.id === id)!.permsLog, log, "令牌列表带审计, 前端直接显示");
  for (let i = 0; i < CTX_PERMS_LOG_MAX + 3; i++) await t.setPerms(ISSUER, id, i % 2 ? ["read", "send"] : ["read"]);
  assert.equal(t.ctx.store.grant(id)!.permsLog!.length, CTX_PERMS_LOG_MAX);
});
