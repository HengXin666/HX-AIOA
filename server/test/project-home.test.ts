import assert from "node:assert/strict";
import { test } from "node:test";
import { NOVICE_WORKSPACE_ID, dmChannel } from "@hx-aioa/protocol";
import { ensureChannel } from "../src/chat-ids";
import { MY_PROJECT_ID, MY_PROJECT_NAME } from "../src/projects/constants";
import { homeOrphans, wireHomes } from "../src/projects/home";
import { OWNER_UID } from "./chat-core";
import { projectCore } from "./project-kit";

// 用户 2026-12-05: "现在不应该有任何"未分组"或"未归类"的内容存在"; 每个群都要在一个项目里
function homed() {
  const t = projectCore();
  t.projects.ensureProject({ id: MY_PROJECT_ID, workspace: NOVICE_WORKSPACE_ID, name: MY_PROJECT_NAME, access: "invite", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });
  t.projects.joinProject(MY_PROJECT_ID, OWNER_UID, "admin");
  wireHomes(t.core);
  return t;
}

test("在项目里新建群落在这个项目; 不带项目建的群与按名字自动建的群收进我的项目", async () => {
  const t = homed();
  const a = await t.project("u_in", {});
  const g = (await t.req("u_in", "POST", "/chats", { title: "群", project: a })).body.chat as { channel: string };
  assert.equal(t.projects.projectOf(g.channel), a);
  assert.ok(!t.projects.places([MY_PROJECT_ID]).some((p) => p.channel === g.channel));
  const o = (await t.req("owner", "POST", "/chats", { title: "散群" })).body.chat as { channel: string };
  assert.equal(t.projects.projectOf(o.channel), MY_PROJECT_ID);
  assert.equal(t.projects.projectOf(ensureChannel(t.chats, "ci")), MY_PROJECT_ID);
});

test("回填: 没位置的群收进我的项目, 单聊, 删掉的群与已有位置的不动, 可重跑", async () => {
  const t = homed();
  const a = await t.project("u_in", {});
  t.chats.replaceChat({ channel: "loose", updated: 1 });
  t.chats.replaceChat({ channel: "gone", updated: 1, deleted: 2 });
  t.chats.replaceChat({ channel: "placed", updated: 1 });
  t.projects.setPlace({ channel: "placed", project: a, ord: 0 });
  const dm = dmChannel("u_in", "u_out");
  t.chats.replaceChat({ channel: dm, kind: "dm", updated: 1 });
  assert.deepEqual(homeOrphans(t.core), ["loose"]);
  assert.equal(t.projects.projectOf("loose"), MY_PROJECT_ID);
  assert.equal(t.projects.projectOf("placed"), a);
  assert.equal(t.projects.placeOf("gone"), null);
  assert.equal(t.projects.placeOf(dm), null);
  assert.deepEqual(homeOrphans(t.core), []);
});

test("删项目与移出项目: 群回到我的项目, 不再出现没有项目的群; 我的项目不能删", async () => {
  const t = homed();
  const a = await t.project("u_in", {});
  const g = (await t.req("u_in", "POST", "/chats", { title: "群", project: a })).body.chat as { channel: string };
  assert.equal((await t.req("u_in", "PUT", `/chats/${g.channel}/place`, { project: null })).status, 200);
  assert.equal(t.projects.projectOf(g.channel), MY_PROJECT_ID);
  assert.equal((await t.req("owner", "PUT", `/chats/${g.channel}/place`, { project: a })).status, 200);
  assert.equal((await t.req("u_in", "DELETE", `/projects/${a}`)).status, 200);
  assert.equal(t.projects.projectOf(g.channel), MY_PROJECT_ID);
  assert.equal((await t.req("owner", "DELETE", `/projects/${MY_PROJECT_ID}`)).status, 400);
});

test("子号在我的项目里的群: 项目视图里看得到这个项目, 只列他在的群, 不能管理", async () => {
  const t = homed();
  t.chats.replaceChat({ channel: "g1", title: "一", updated: 1 });
  t.chats.replaceChat({ channel: "g2", updated: 1 });
  t.rooms.add("g1", "u_out", "member");
  homeOrphans(t.core);
  const res = await t.req("u_out", "GET", "/projects");
  const mine = (res.body.projects as { id: string; manage: boolean; role?: string; chats: { channel: string }[] }[]).find((p) => p.id === MY_PROJECT_ID);
  assert.ok(mine);
  assert.deepEqual(mine.chats.map((c) => c.channel), ["g1"]);
  assert.equal(mine.manage, false);
  assert.equal(mine.role, undefined);
  assert.ok(!(await t.visible("u_in")).includes(MY_PROJECT_ID));
});
