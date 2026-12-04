import assert from "node:assert/strict";
import { test } from "node:test";
import { OWNER_UID } from "./chat-core";
import { TEAM, projectCore } from "./project-kit";

test("待审批项目: 发起人建群, 拉人, 放群, 加域都 409; 通过审批后才行", async () => {
  const t = projectCore();
  await t.req("u_wa", "PATCH", `/workspaces/${TEAM}`, { createProject: "approval" });
  const p = await t.project("u_in", {});
  t.chats.replaceChat({ channel: "loose", updated: 1 });
  t.rooms.add("loose", "u_in", "admin");
  const tries = async () => [
    (await t.req("u_in", "POST", "/chats", { title: "群", project: p })).status,
    (await t.req("u_in", "POST", `/projects/${p}/members`, { user: "u_in2" })).status,
    (await t.req("u_in", "PUT", "/chats/loose/place", { project: p })).status,
    (await t.req("u_in", "POST", `/projects/${p}/domains`, { name: "域" })).status,
  ];
  assert.deepEqual(await tries(), [409, 409, 409, 409]);
  assert.equal(t.projects.projectRole(p, "u_in2"), undefined);
  assert.equal(t.projects.placeOf("loose"), null);
  assert.equal(t.projects.places([p]).length, 0);
  assert.equal((await t.req("u_wa", "POST", `/projects/${p}/approve`)).status, 200);
  assert.deepEqual(await tries(), [200, 200, 200, 200]);
});

test("项目成员: 不带 role 不降级, 最后一个管理员不能降也不能走, 系统管理员的身份别人改不了", async () => {
  const t = projectCore();
  const p = await t.project("u_in", {});
  const add = (body: Record<string, unknown>) => t.req("u_in", "POST", `/projects/${p}/members`, body);
  const member = (uid: string, method: string, body?: unknown) => t.req("u_in", method, `/projects/${p}/members/${uid}`, body);
  assert.equal((await add({ user: "u_in2", role: "admin" })).status, 200);
  assert.equal((await add({ user: "u_in2" })).status, 200);
  assert.equal(t.projects.projectRole(p, "u_in2"), "admin");
  assert.equal((await member("u_in2", "PATCH", { role: "member" })).status, 200);
  assert.equal((await member("u_in", "PATCH", { role: "member" })).status, 409);
  assert.equal((await add({ user: "u_in", role: "member" })).status, 409);
  assert.equal((await member("u_in", "DELETE")).status, 409);
  assert.equal(t.projects.projectRole(p, "u_in"), "admin");
  t.projects.joinProject(p, OWNER_UID, "member");
  assert.equal((await member(OWNER_UID, "PATCH", { role: "admin" })).status, 403);
  assert.equal(t.projects.projectRole(p, OWNER_UID), "member");
  assert.equal((await t.req("owner", "PATCH", `/projects/${p}/members/u_in2`, { role: "admin" })).status, 200);
  assert.equal((await member("u_in", "PATCH", { role: "member" })).status, 200);
});
