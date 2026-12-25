import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENT_KINDS, agentRootPerms, presetApply, withRootPerms, type CtxGrant, type CtxPerm, type Project } from "@hx-aioa/protocol";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { handleCtx } from "../src/ctx/route";
import { CtxService } from "../src/ctx/service";
import { BASE, OWNER_UID, call, chatCore, memberWho } from "./chat-core";

const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const proj = (id: string): Project => ({ id, workspace: WS, name: id, access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });

function setup() {
  const t = chatCore([ISSUER]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) } });
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.joinWorkspace(WS, ISSUER, "member");
  t.projects.ensureProject(proj("j:a"));
  t.projects.place(G1, "j:a", 0);
  const api = (method: string, path: string, body?: unknown) =>
    call(t.core, CTX_GRANT_ROUTES, memberWho(ISSUER), method, path, body).catch((e) => ({ status: e.status as number, body: {} as Record<string, unknown> }));
  const me = async (token: string) => {
    const url = new URL(BASE + "/api/v1/ctx/me");
    const res = await handleCtx(t.core, new Request(url, { headers: { Authorization: `Bearer ${token}` } }), url);
    return (await res.json()) as { perms: CtxPerm[] };
  };
  const issue = async (perms: CtxPerm[], name = "A") => {
    const r = await api("POST", "/api/v1/ctx-grants", { kind: "local", name, scope: { kind: "project", id: "j:a" }, perms });
    assert.equal(r.status, 200);
    return { id: (r.body.grant as CtxGrant).id, token: r.body.token as string };
  };
  const patch = (id: string, body: unknown) => api("PATCH", `/api/v1/ctx-grants/${id}`, body);
  return { ctx, issue, patch, me };
}

test("#1488 套预设只并不减, 按允许集收窄", () => {
  assert.deepEqual(presetApply(["read", "register"], "dev", ["read", "listen", "send", "register", "provision"]), ["read", "listen", "send", "register", "provision"], "已有的 register 不被开发者预设冲掉");
  assert.deepEqual(presetApply([], "admin", ["read", "send"]), ["read", "send"], "不超授权人能给的");
  assert.deepEqual(presetApply(["read"], "root", ["read", "listen", "send", "dispatch"]), ["read", "listen", "send", "dispatch"], "root 即允许集全部");
});

test("#1488 root 展开到种类允许集, 以后新增的权限自动包含; 子令牌不继承 register/dispatch/provision", () => {
  const g = { kind: "local" as const, root: true, perms: ["read"] as CtxPerm[] };
  assert.deepEqual(withRootPerms(g).perms, [...AGENT_KINDS.local.perms], "按种类允许集现算, 不看存的 perms: 允许集加了新权限, root 就有");
  assert.deepEqual(agentRootPerms({ kind: "local", parent: "p" }), ["read", "listen", "send"]);
  assert.deepEqual(withRootPerms({ kind: "local" as const, perms: ["read"] as CtxPerm[] }).perms, ["read"], "没开 root 原样");
});

test("#1488 PATCH root: 全给并记审计, 关掉保留当前权限, root 开着不能单改 perms", async () => {
  const t = setup();
  const { id, token } = await t.issue(["read", "send"]);
  const on = await t.patch(id, { root: true });
  assert.equal(on.status, 200);
  const g = on.body.grant as CtxGrant;
  assert.equal(g.root, true);
  assert.deepEqual(g.perms, [...AGENT_KINDS.local.perms]);
  assert.deepEqual((await t.me(token)).perms, [...AGENT_KINDS.local.perms], "令牌下一次请求就是全给");
  assert.deepEqual(g.permsLog?.at(-1)?.from, ["read", "send"]);
  assert.equal((await t.patch(id, { perms: ["read"] })).status, 400, "root 开着时不收单独的 perms");
  assert.equal((await t.patch(id, { root: "yes" })).status, 400);
  const off = await t.patch(id, { root: false, perms: ["read", "listen", "send", "provision"] });
  assert.equal(off.status, 200, "关 root 同时微调");
  assert.equal((off.body.grant as CtxGrant).root, undefined);
  assert.deepEqual((off.body.grant as CtxGrant).perms, ["read", "listen", "send", "provision"]);
  const { id: id2 } = await t.issue(["read"], "B");
  await t.patch(id2, { root: true });
  const kept = await t.patch(id2, { root: false });
  assert.deepEqual((kept.body.grant as CtxGrant).perms, [...AGENT_KINDS.local.perms], "只关 root 不冲掉已给的权限");
  assert.equal(t.ctx.store.grant(id)!.root, undefined);
});
