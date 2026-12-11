import assert from "node:assert/strict";
import { test } from "node:test";
import { NOVICE_WORKSPACE_ID, dmChannel } from "@hx-aioa/protocol";
import { createInvite } from "../src/accounts/routes-admin";
import { Directory } from "../src/accounts/directory";
import type { Accounts } from "../src/accounts/service";
import { inviteWorkspaces, joinWorkspaces, wireProjects } from "../src/projects/wire";
import { OWNER_UID, user } from "./chat-core";
import { TEAM, projectCore } from "./project-kit";
import { projectTables } from "../src/projects/schema";
import { memSql } from "./sql";

test("createProject 三档: anyone 直接建, approval 建成待审批, admin 成员 403; 新手村谁都不能建也不能改", async () => {
  const t = projectCore();
  const a = await t.project("u_in", {});
  assert.equal(t.projects.project(a)?.status, "active");
  assert.equal(t.projects.projectRole(a, "u_in"), "admin");
  assert.equal((await t.req("u_in", "PATCH", `/workspaces/${TEAM}`, { createProject: "approval" })).status, 403);
  assert.equal((await t.req("u_wa", "PATCH", `/workspaces/${TEAM}`, { createProject: "approval" })).status, 200);
  assert.equal(t.projects.project(await t.project("u_in", {}))?.status, "pending");
  assert.equal(t.projects.project(await t.project("u_wa", {}))?.status, "active");
  await t.req("u_wa", "PATCH", `/workspaces/${TEAM}`, { createProject: "admin" });
  assert.equal((await t.req("u_in", "POST", "/projects", { workspace: TEAM, name: "x" })).status, 403);
  assert.equal((await t.req("u_out", "POST", "/projects", { workspace: TEAM, name: "x" })).status, 403);
  for (const u of ["owner", "u_in"]) assert.equal((await t.req(u, "POST", "/projects", { workspace: NOVICE_WORKSPACE_ID, name: "x" })).status, 403);
  assert.equal((await t.req("owner", "PATCH", `/workspaces/${NOVICE_WORKSPACE_ID}`, { createProject: "anyone" })).status, 403);
  assert.equal((await t.req("owner", "DELETE", `/workspaces/${NOVICE_WORKSPACE_ID}`)).status, 403);
});

test("待审批项目只有发起人与工作区管理员看得到; 管理员通过后才对别人可见, 驳回即删除", async () => {
  const t = projectCore();
  await t.req("u_wa", "PATCH", `/workspaces/${TEAM}`, { createProject: "approval" });
  const p = await t.project("u_in", { access: "workspace" });
  assert.ok((await t.visible("u_in")).includes(p));
  assert.ok((await t.visible("u_wa")).includes(p));
  assert.ok((await t.visible("owner")).includes(p));
  assert.ok(!(await t.visible("u_in2")).includes(p));
  assert.equal((await t.req("u_in2", "POST", `/projects/${p}/approve`)).status, 404);
  assert.equal((await t.req("u_in", "POST", `/projects/${p}/approve`)).status, 403);
  assert.equal((await t.req("u_wa", "POST", `/projects/${p}/approve`)).status, 200);
  assert.ok((await t.visible("u_in2")).includes(p));
  const q = await t.project("u_in", {});
  assert.equal((await t.req("u_wa", "DELETE", `/projects/${q}/approve`)).status, 200);
  assert.equal(t.projects.project(q), null);
});

test("工作区成员: 工作区管理员能加移普通成员, 任命或移出管理员只有系统管理员; 普通成员不能管; 新手村不能退出", async () => {
  const t = projectCore();
  assert.equal((await t.req("u_in", "PUT", `/workspaces/${TEAM}/members`, { user: "u_out" })).status, 403);
  assert.equal((await t.req("u_wa", "PUT", `/workspaces/${TEAM}/members`, { user: "u_out" })).status, 200);
  assert.equal(t.projects.workspaceRole(TEAM, "u_out"), "member");
  assert.equal((await t.req("u_wa", "PUT", `/workspaces/${TEAM}/members`, { user: "u_in", role: "admin" })).status, 403);
  assert.equal((await t.req("owner", "PUT", `/workspaces/${TEAM}/members`, { user: "u_in", role: "admin" })).status, 200);
  assert.equal((await t.req("u_wa", "DELETE", `/workspaces/${TEAM}/members/u_in`)).status, 403);
  assert.equal((await t.req("u_wa", "DELETE", `/workspaces/${TEAM}/members/u_out`)).status, 200);
  assert.equal(t.projects.workspaceRole(TEAM, "u_out"), undefined);
  assert.equal((await t.req("owner", "DELETE", `/workspaces/${NOVICE_WORKSPACE_ID}/members/u_out`)).status, 403);
  assert.equal((await t.req("u_in", "POST", "/workspaces", { name: "新" })).status, 403);
  assert.equal((await t.req("owner", "POST", "/workspaces", { name: "新" })).status, 200);
  assert.equal((await t.req("owner", "DELETE", `/workspaces/${TEAM}`)).status, 200);
});

test("账号邀请的工作区: 系统管理员任选, 工作区管理员只能选自己管的, 普通成员不能发; 注册后进这些工作区", async () => {
  const t = projectCore();
  t.projects.ensureWorkspace({ id: "w:other", name: "别的", createProject: "anyone", builtin: false, ord: 2 });
  const dir = new Directory(memSql());
  const a = { dir, inviteWorkspaces: (uid: string | null, sys: boolean) => inviteWorkspaces(t.core, uid, sys) } as unknown as Accounts;
  const as = (id: string, role: "owner" | "admin" | "member") => ({ user: user(id), role, actor: id });
  const make = async (w: ReturnType<typeof as>, b: Record<string, unknown>) => {
    try {
      return { status: 200, body: (await (await createInvite(a, w, b)).json()) as { workspaces?: string[] } };
    } catch (e) {
      return { status: (e as { status: number }).status, body: {} };
    }
  };
  const all = await make(as(OWNER_UID, "owner"), { workspaces: [TEAM, "w:other", NOVICE_WORKSPACE_ID] });
  assert.deepEqual(all.body.workspaces, [TEAM, "w:other"]);
  assert.deepEqual((await make(as("u_wa", "member"), { workspaces: [TEAM] })).body.workspaces, [TEAM]);
  assert.equal((await make(as("u_wa", "member"), { workspaces: ["w:other"] })).status, 400);
  assert.equal((await make(as("u_wa", "member"), { role: "admin" })).status, 403);
  assert.equal((await make(as("u_in", "member"), {})).status, 403);
  assert.deepEqual((await make(as("u_in", "admin"), {})).body.workspaces, []);
  joinWorkspaces(t.core, "u_new", all.body.workspaces ?? []);
  assert.equal(t.projects.workspaceRole("w:other", "u_new"), "member");
});

test("群邀请码注册的新账号归入该群所在项目的工作区", async () => {
  const t = projectCore();
  const p = await t.project("u_wa", {});
  t.projects.place("g1", p, 0);
  const { code } = await t.rooms.createInvite("g1", 3600_000, 5);
  const a = {} as Accounts;
  wireProjects(a, t.core, t.sql, (fn) => fn());
  await a.joinRoom!("u_out", code);
  assert.equal(t.projects.workspaceRole(TEAM, "u_out"), "member");
  assert.equal(t.rooms.member("g1", "u_out")?.role, "member");
});

test("先读后加入: 看得到的项目里的群不是成员也能读历史, 邀请制的读不到; 加入后成为成员", async () => {
  const t = projectCore();
  const open = await t.project("u_wa", { access: "workspace" });
  const closed = await t.project("u_wa", { access: "invite" });
  t.projects.place("g1", open, 0);
  t.projects.place("g2", closed, 0);
  assert.equal((await t.req("u_in", "GET", "/chats/g1/messages")).status, 200);
  assert.equal((await t.req("u_out", "GET", "/chats/g1/messages")).status, 403);
  assert.equal((await t.req("u_in", "GET", "/chats/g2/messages")).status, 403);
  assert.equal(t.rooms.member("g1", "u_in"), null);
  assert.equal((await t.req("u_in", "POST", `/projects/${closed}/join`)).status, 404);
  assert.equal((await t.req("u_in", "POST", `/projects/${open}/join`)).status, 200);
  assert.equal(t.rooms.member("g1", "u_in")?.role, "member");
  const inv = await t.req("u_wa", "POST", `/projects/${closed}/invites`, {});
  assert.equal((await t.req("u_out", "POST", `/projects/${closed}/join`, { code: inv.body.code })).status, 200);
  assert.equal(t.projects.projectRole(closed, "u_out"), "member");
});

test("放群: 要管得了目标项目, 跨项目挪还要管得了原项目; 单聊与别的项目的域不行; 删域平铺", async () => {
  const t = projectCore();
  const a = await t.project("u_in", { access: "invite" });
  const b = await t.project("u_in2", { access: "invite" });
  const g = (await t.req("u_in", "POST", "/chats", { title: "群", project: a })).body.chat as { channel: string };
  assert.equal(t.projects.projectOf(g.channel), a);
  assert.equal((await t.req("u_out", "POST", "/chats", { title: "群" })).status, 403);
  assert.equal((await t.req("u_in", "PUT", `/chats/${g.channel}/place`, { project: b })).status, 403);
  assert.equal((await t.req("u_in2", "PUT", `/chats/${g.channel}/place`, { project: b })).status, 403);
  t.projects.joinProject(b, "u_in", "admin");
  const dom = (await t.req("u_in2", "POST", `/projects/${b}/domains`, { name: "域" })).body.domain as { id: string };
  assert.equal((await t.req("u_in", "PUT", `/chats/${g.channel}/place`, { project: a, domain: dom.id })).status, 400);
  assert.equal((await t.req("u_in", "PUT", `/chats/${g.channel}/place`, { project: b, domain: dom.id })).status, 200);
  assert.equal(t.projects.placeOf(g.channel)?.domain, dom.id);
  const dm = dmChannel("u_in", "u_out");
  t.chats.replaceChat({ channel: dm, kind: "dm", updated: 1 });
  // 别人之间的单聊母号看不到, 当群不存在 (#487)
  assert.equal((await t.req("owner", "PUT", `/chats/${encodeURIComponent(dm)}/place`, { project: a })).status, 404);
  assert.equal((await t.req("u_in2", "DELETE", `/projects/${b}/domains/${dom.id}`)).status, 200);
  assert.deepEqual(t.projects.placeOf(g.channel), { channel: g.channel, project: b, ord: 0 });
  t.chats.replaceChat({ channel: "loose", updated: 1 });
  assert.equal((await t.req("u_in", "PUT", "/chats/loose/place", { project: a })).status, 403);
  assert.equal((await t.req("owner", "PUT", "/chats/loose/place", { project: a })).status, 200);
});

test("未归类群的邀请码带工作区: 权限同账号邀请, 注册后进这些工作区; 已归类的群不能带", async () => {
  const t = projectCore();
  t.rooms.add("g2", "u_wa", "admin");
  t.rooms.add("g2", "u_in", "admin");
  const make = (uid: string, grp: string, workspaces: string[]) => t.req(uid, "POST", `/chats/${grp}/invites`, { workspaces });
  assert.equal((await make("u_in", "g2", [TEAM])).status, 400);
  assert.equal((await make("u_in", "g2", [NOVICE_WORKSPACE_ID])).status, 200);
  const ok = await make("u_wa", "g2", [TEAM]);
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body.workspaces, [TEAM]);
  const a = {} as Accounts;
  wireProjects(a, t.core, t.sql, (fn) => fn());
  await a.joinRoom!("u_out", ok.body.code as string);
  assert.equal(t.projects.workspaceRole(TEAM, "u_out"), "member");
  t.projects.place("g2", await t.project("u_wa", {}), 0);
  assert.equal((await make("owner", "g2", [TEAM])).status, 400);
});

test("工作区图标 (#399): 工作区管理员可设可清, 成员 403, 格式不对 400, 随 GET /workspaces 下发; 老库补列", async () => {
  const t = projectCore();
  const icons = async (uid: string) => ((await t.req(uid, "GET", "/workspaces")).body as { workspaces: { id: string; icon?: string }[] }).workspaces.find((w) => w.id === TEAM)?.icon;
  assert.equal((await t.req("u_in", "PATCH", `/workspaces/${TEAM}`, { icon: "img:0123abcd" })).status, 403);
  assert.equal((await t.req("u_wa", "PATCH", `/workspaces/${TEAM}`, { icon: "../x" })).status, 400);
  assert.equal((await t.req("u_wa", "PATCH", `/workspaces/${TEAM}`, { icon: "img:0123abcd" })).status, 200);
  assert.equal(await icons("u_in"), "img:0123abcd");
  assert.equal((await t.req("u_wa", "PATCH", `/workspaces/${TEAM}`, { createProject: "admin" })).status, 200);
  assert.equal(await icons("u_out"), "img:0123abcd", "改别的字段不动图标");
  assert.equal((await t.req("owner", "PATCH", `/workspaces/${NOVICE_WORKSPACE_ID}`, { icon: "server" })).status, 200);
  assert.equal((await t.req("u_wa", "PATCH", `/workspaces/${TEAM}`, { icon: null })).status, 200);
  assert.equal(await icons("u_in"), undefined);
  const sql = memSql();
  sql.exec("CREATE TABLE workspace (id TEXT PRIMARY KEY, name TEXT NOT NULL, create_project TEXT NOT NULL, builtin INTEGER NOT NULL, created INTEGER NOT NULL, ord INTEGER NOT NULL)");
  projectTables(sql);
  assert.ok(sql.exec<{ name: string }>("SELECT name FROM pragma_table_info('workspace')").toArray().some((c) => c.name === "icon"));
});

test("项目图标 (#411): 能管理项目的人可设可清, 成员 403, 格式不对 400, 随 GET /projects 与帧增量下发; 老库补列", async () => {
  const t = projectCore();
  const id = await t.project("u_wa", {});
  assert.equal((await t.req("u_wa", "POST", `/projects/${id}/join`)).status, 200);
  assert.equal((await t.req("u_in", "POST", `/projects/${id}/join`)).status, 200);
  const icon = async (uid: string) => ((await t.req(uid, "GET", "/projects")).body as { projects: { id: string; icon?: string }[] }).projects.find((p) => p.id === id)?.icon;
  assert.equal((await t.req("u_in", "PATCH", `/projects/${id}`, { icon: "img:0123abcd" })).status, 403);
  assert.equal((await t.req("u_wa", "PATCH", `/projects/${id}`, { icon: "../x" })).status, 400);
  const r = await t.req("u_wa", "PATCH", `/projects/${id}`, { icon: "img:0123abcd" });
  assert.equal(r.status, 200);
  assert.equal((r.body as { project: { icon?: string } }).project.icon, "img:0123abcd");
  assert.equal(await icon("u_in"), "img:0123abcd");
  assert.equal((await t.req("u_wa", "PATCH", `/projects/${id}`, { name: "改名" })).status, 200);
  assert.equal(await icon("u_in"), "img:0123abcd", "改别的字段不动图标");
  assert.equal((await t.req("u_wa", "PATCH", `/projects/${id}`, { icon: null })).status, 200);
  assert.equal(await icon("u_in"), undefined);
  const sql = memSql();
  sql.exec("CREATE TABLE project (id TEXT PRIMARY KEY, workspace TEXT NOT NULL, name TEXT NOT NULL, access TEXT NOT NULL, status TEXT NOT NULL, created_by TEXT NOT NULL, created INTEGER NOT NULL, ord INTEGER NOT NULL)");
  projectTables(sql);
  projectTables(sql);
  assert.ok(sql.exec<{ name: string }>("SELECT name FROM pragma_table_info('project')").toArray().some((c) => c.name === "icon"));
});

test("域头像 (#457): 能管理项目的人可设可清, 成员 403, 格式不对 400, 随 GET /projects 下发, 改名不动它; 老库补列", async () => {
  const t = projectCore();
  const id = await t.project("u_wa", {});
  assert.equal((await t.req("u_in", "POST", `/projects/${id}/join`)).status, 200);
  const dom = (await t.req("u_wa", "POST", `/projects/${id}/domains`, { name: "前端" })).body.domain as { id: string };
  const path = `/projects/${id}/domains/${dom.id}`;
  const icon = async () => ((await t.req("u_in", "GET", "/projects")).body as { projects: { id: string; domains: { id: string; icon?: string }[] }[] }).projects.find((p) => p.id === id)?.domains.find((d) => d.id === dom.id)?.icon;
  assert.equal(await icon(), undefined, "没设不写, 不自动分配");
  assert.equal((await t.req("u_in", "PATCH", path, { icon: "img:0123abcd" })).status, 403);
  assert.equal((await t.req("u_wa", "PATCH", path, { icon: "../x" })).status, 400);
  assert.equal((await t.req("u_wa", "PATCH", path, { icon: "img:0123abcd" })).status, 200);
  assert.equal(await icon(), "img:0123abcd");
  assert.equal((await t.req("u_wa", "PATCH", path, { name: "后端" })).status, 200);
  assert.equal(await icon(), "img:0123abcd", "改名不动头像");
  assert.equal((await t.req("u_wa", "PATCH", path, { icon: null })).status, 200);
  assert.equal(await icon(), undefined);
  const sql = memSql();
  sql.exec("CREATE TABLE domain (id TEXT PRIMARY KEY, project TEXT NOT NULL, name TEXT NOT NULL, ord INTEGER NOT NULL)");
  projectTables(sql);
  assert.ok(sql.exec<{ name: string }>("SELECT name FROM pragma_table_info('domain')").toArray().some((c) => c.name === "icon"));
});
