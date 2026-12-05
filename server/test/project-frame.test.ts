import assert from "node:assert/strict";
import { test } from "node:test";
import { DM_PROJECT_ID, NOVICE_WORKSPACE_ID, type ProjectsFrame } from "@hx-aioa/protocol";
import { OWNER_UID, type FakeWs } from "./chat-core";
import { TEAM, projectCore } from "./project-kit";
import { deleteGroup } from "../src/api-chat-delete";

const framesOf = (ws: FakeWs, t: string) => ws.frames.filter((f) => f.t === t);
const projects = (ws: FakeWs) => framesOf(ws, "projects") as unknown as ProjectsFrame[];
const upserted = (ws: FakeWs) => projects(ws).flatMap((f) => (f.upsert?.projects ?? []).map((p) => p.id));
const removed = (ws: FakeWs) => projects(ws).flatMap((f) => f.remove?.projects ?? []);

function online() {
  const t = projectCore();
  const ws = Object.fromEntries(["u_wa", "u_in", "u_out"].map((u) => [u, t.connect({ uid: u, member: true })])) as Record<string, FakeWs>;
  ws.owner = t.connect({ uid: OWNER_UID });
  const clear = () => Object.values(ws).forEach((w) => (w.frames.length = 0));
  return { ...t, ws, clear, flush: () => t.core.projectFeed.flush() };
}

test("整份帧: 按收帧人计算, 邀请制项目只给成员与管理者, 私聊项目固定在内", async () => {
  const t = online();
  const p = await t.project("u_wa", { access: "invite" });
  for (const u of ["u_in", "u_wa"]) await t.core.projectFeed.sendFull(t.ws[u]!, u);
  const full = (u: string) => projects(t.ws[u]!).find((f) => f.full)!.full!;
  assert.deepEqual(full("u_in").workspaces.map((w) => w.id).sort(), [NOVICE_WORKSPACE_ID, TEAM].sort());
  assert.deepEqual(full("u_in").projects.map((x) => x.id), [DM_PROJECT_ID]);
  assert.deepEqual(full("u_wa").projects.map((x) => x.id), [DM_PROJECT_ID, p]);
  const team = full("u_in").workspaces.find((w) => w.id === TEAM)!;
  assert.equal(team.create, "direct");
  assert.equal(team.createProject, undefined);
  assert.equal(full("u_in").workspaces.find((w) => w.id === NOVICE_WORKSPACE_ID)!.create, "no");
});

test("增量只发给受影响的在线的人: 邀请制项目的非成员始终收不到, 加入时推 upsert 与群资料, 退出推 remove", async () => {
  const t = online();
  const p = await t.project("u_wa", { access: "invite" });
  t.projects.place("g1", p, 0);
  await t.flush();
  assert.deepEqual(upserted(t.ws.u_wa!), [p]);
  assert.deepEqual(upserted(t.ws.owner!), [p]);
  assert.equal(projects(t.ws.u_in!).length, 0);
  t.clear();
  await t.req("u_wa", "POST", `/projects/${p}/members`, { user: "u_in" });
  await t.flush();
  assert.equal((projects(t.ws.u_in!)[0]?.upsert?.projects ?? [])[0]?.role, "member");
  assert.deepEqual(framesOf(t.ws.u_in!, "chat_sync").map((f) => f.channel), ["g1"]);
  assert.equal(projects(t.ws.u_wa!).length, 0);
  await t.req("u_wa", "PATCH", `/projects/${p}`, { name: "改名" });
  await t.req("u_wa", "PATCH", `/projects/${p}`, { name: "再改" });
  await t.flush();
  assert.equal(projects(t.ws.u_wa!).length, 1);
  assert.equal(projects(t.ws.u_wa!)[0]?.upsert?.projects?.[0]?.name, "再改");
  t.clear();
  await t.req("u_in", "DELETE", `/projects/${p}/members/u_in`);
  await t.flush();
  assert.deepEqual(removed(t.ws.u_in!), [p]);
  assert.deepEqual(framesOf(t.ws.u_in!, "chat_sync"), [{ t: "chat_sync", topic: "chats", channel: "g1" }]);
  assert.ok(!JSON.stringify(t.ws.u_out!.frames).includes(p));
});

test("可见性变化: invite 改 workspace 后本工作区的人收到 upsert, 改回去收到 remove, 别的工作区的人什么都收不到", async () => {
  const t = online();
  const p = await t.project("u_wa", { access: "invite" });
  await t.flush();
  t.clear();
  await t.req("u_wa", "PATCH", `/projects/${p}`, { access: "workspace" });
  await t.flush();
  assert.deepEqual(upserted(t.ws.u_in!), [p]);
  assert.equal(projects(t.ws.u_in!)[0]?.upsert?.projects?.[0]?.role, undefined);
  await t.req("u_wa", "PATCH", `/projects/${p}`, { access: "invite" });
  await t.flush();
  assert.deepEqual(removed(t.ws.u_in!), [p]);
  assert.equal(projects(t.ws.u_out!).length, 0);
});

test("星标: 只回看得到的, 本人其它设备收到 stars 增量", async () => {
  const t = online();
  const hidden = await t.project("u_wa", { access: "invite" });
  const open = await t.project("u_wa", { access: "public" });
  await t.flush();
  t.clear();
  const r = await t.req("u_in", "PUT", "/stars", { stars: [{ k: "project", id: hidden }, { k: "project", id: open }, { k: "chat", id: "nope" }] });
  assert.deepEqual(r.body.stars, [{ k: "project", id: open }]);
  assert.equal((await t.req("u_in", "PUT", "/stars", { stars: [{ k: "x", id: "1" }] })).status, 400);
  await t.flush();
  assert.deepEqual(projects(t.ws.u_in!)[0]?.stars, [{ k: "project", id: open }]);
  assert.equal(projects(t.ws.u_out!).length, 0);
});

test("删群: 群在项目里时, 看得到项目的在线的人收到少了这个群的项目增量", async () => {
  const t = online();
  const p = await t.project("u_wa", { access: "workspace" });
  t.projects.place("g1", p, 0);
  await t.flush();
  t.clear();
  // 夹具没有插件与文件, 删群只关心项目增量
  Object.assign(t.core, { plugins: { list: () => [] }, l2a: { publish() {} }, files: { dropGroup: async () => {} } });
  await deleteGroup(t.core, "g1");
  await t.flush();
  for (const u of ["u_wa", "u_in"]) {
    const ps = projects(t.ws[u]!).flatMap((f) => f.upsert?.projects ?? []);
    assert.deepEqual(ps.map((x) => [x.id, x.chats.length]), [[p, 0]], u);
  }
  assert.equal(projects(t.ws.u_out!).length, 0);
});

test("项目图标 (#411): 改了推增量给看得到的在线的人, 整份也带上", async () => {
  const t = online();
  const p = await t.project("u_wa", {});
  await t.flush();
  t.clear();
  await t.req("u_wa", "PATCH", `/projects/${p}`, { icon: "svg:0123abcd" });
  await t.flush();
  const icon = (u: string) => projects(t.ws[u]!).flatMap((f) => f.upsert?.projects ?? []).find((x) => x.id === p)?.icon;
  assert.equal(icon("u_in"), "svg:0123abcd");
  assert.equal(icon("u_wa"), "svg:0123abcd");
  assert.equal(projects(t.ws.u_out!).length, 0);
  await t.core.projectFeed.sendFull(t.ws.u_in!, "u_in");
  assert.equal(projects(t.ws.u_in!).find((f) => f.full)!.full!.projects.find((x) => x.id === p)?.icon, "svg:0123abcd");
});
