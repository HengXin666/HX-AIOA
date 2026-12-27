import assert from "node:assert/strict";
import { test } from "node:test";
import { DM_PROJECT_ID, NOVICE_WORKSPACE_ID, dmChannel, parseClientFrame, type Project, type SendFrame } from "@hx-aioa/protocol";
import { chatSend } from "../src/chat-send";
import { PROTO_V1 } from "../src/constants";
import { MY_PROJECT_ID, SETTING_CHAT_FOLDERS } from "../src/projects/constants";
import { homeOrphans } from "../src/projects/home";
import { migrateProjects } from "../src/projects/migrate";
import { joinOnSend } from "../src/projects/sync";
import { roleIn } from "../src/room-access";
import type { Attachment } from "../src/sockets";
import { OWNER_UID, chatCore, memberWho } from "./chat-core";

const WS = "w:team";
const GRP = "1001";
const send = (channel: string) => parseClientFrame(JSON.stringify({ t: "send", cid: "c1", channel, body: { kind: "text", text: "你好" } })) as SendFrame;
const proj = (id: string, access: Project["access"], over: Partial<Project> = {}): Project => ({ id, workspace: WS, name: id, access, status: "active", createdBy: "u_pa", created: 1, ord: 0, ...over });

// 工作区 team: u_wa 管理员, u_in 成员; u_out 只在新手村; u_pa 是项目管理员
function setup(access: Project["access"]) {
  const t = chatCore(["u_wa", "u_in", "u_out", "u_pa"]);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.joinWorkspace(WS, "u_wa", "admin");
  t.projects.joinWorkspace(WS, "u_in", "member");
  t.projects.ensureProject(proj("j:p", access));
  t.projects.joinProject("j:p", "u_pa", "admin");
  t.projects.place(GRP, "j:p", 0);
  const post = (uid: string) => chatSend(t.core, t.connect({ uid, member: true }), { device: "d", proto: PROTO_V1, role: "client", uid, member: true } as Attachment, send(GRP), null);
  const members = () => t.rooms.members(GRP).map((m) => m.member).sort();
  return { ...t, post, members };
}

test("邀请制项目: 非成员看不到, 读写 403 且不会被加进来; 工作区管理员看得到但不收推送", async () => {
  const t = setup("invite");
  assert.equal(t.projects.canSee("u_in", "j:p"), false);
  assert.equal(roleIn(t.core, memberWho("u_in"), GRP), null);
  await assert.rejects(t.post("u_in"), (e: { status?: number }) => e.status === 403);
  assert.equal(t.projects.projectRole("j:p", "u_in"), undefined);
  assert.equal(t.projects.canSee("u_wa", "j:p"), true);
  assert.equal(t.projects.canSee(OWNER_UID, "j:p"), true);
  assert.deepEqual(t.members(), ["u_pa"]);
});

test("workspace 项目: 本工作区的人发言即加入并收推送, 别的工作区的人看不到也发不了", async () => {
  const t = setup("workspace");
  assert.equal(t.projects.canSee("u_out", "j:p"), false);
  await assert.rejects(t.post("u_out"), (e: { status?: number }) => e.status === 403);
  assert.equal(t.projects.canSee("u_in", "j:p"), true);
  assert.deepEqual(t.members(), ["u_pa"]);
  await t.post("u_in");
  assert.equal(t.projects.projectRole("j:p", "u_in"), "member");
  assert.deepEqual(t.members(), ["u_in", "u_pa"]);
});

test("public 项目: 任何账号可发, 发言后才算成员", async () => {
  const t = setup("public");
  assert.equal(t.projects.canSee("u_out", "j:p"), true);
  assert.equal(t.rooms.member(GRP, "u_out"), null);
  await t.post("u_out");
  assert.equal(t.rooms.member(GRP, "u_out")?.role, "member");
});

test("项目成员拿到项目下全部群: 新放进的群立即可见, 退出项目即失去", () => {
  const t = setup("invite");
  t.projects.joinProject("j:p", "u_in", "member");
  t.rooms.add("2002", "u_in", "member");
  assert.deepEqual(t.rooms.roomsOf("u_in").map((m) => m.grp).sort(), [GRP, "2002"]);
  t.projects.place("3003", "j:p", 1);
  assert.deepEqual(t.rooms.members("3003").map((m) => m.member).sort(), ["u_in", "u_pa"]);
  assert.equal(t.rooms.count("3003"), 2);
  assert.ok(t.rooms.sharedGroups().includes("3003"));
  t.projects.leaveProject("j:p", "u_in");
  assert.deepEqual(t.rooms.roomsOf("u_in").map((m) => m.grp), ["2002"]);
  assert.equal(t.rooms.member("3003", "u_in"), null);
});

test("只经项目进群的人: 置顶落 chat_pref, 不变成直接成员; 后来进群以群成员行为准", () => {
  const t = setup("invite");
  t.projects.joinProject("j:p", "u_in", "member");
  t.rooms.patchPrefs(GRP, "u_in", { pinned: true, read: 3 });
  assert.deepEqual(t.rooms.member(GRP, "u_in")?.prefs, { pinned: true, read: 3 });
  assert.equal(t.sql.exec("SELECT 1 FROM room_member WHERE grp = ? AND member = ?", GRP, "u_in").toArray().length, 0);
  t.rooms.add(GRP, "u_in", "member");
  t.rooms.patchPrefs(GRP, "u_in", { pinned: false });
  assert.deepEqual(t.rooms.member(GRP, "u_in")?.prefs, { pinned: false, read: 3 });
});

test("群内身份取群与项目中较高者; 母号不算进合并成员; 单聊不进项目", () => {
  const t = setup("invite");
  t.rooms.add(GRP, "u_pa", "member");
  t.projects.joinProject("j:p", OWNER_UID, "admin");
  assert.equal(t.rooms.member(GRP, "u_pa")?.role, "admin");
  assert.deepEqual(t.members(), ["u_pa"]);
  const dm = dmChannel("u_in", "u_out");
  assert.equal(t.projects.place(dm, "j:p", 2), false);
  assert.equal(t.projects.projectOf(dm), DM_PROJECT_ID);
  assert.equal(t.projects.projectOf("9999"), null);
});

test("新账号进新手村: 母号是管理员, 别人是成员, 重复加入不降级", () => {
  const t = chatCore();
  t.projects.joinNovice(OWNER_UID);
  t.projects.joinNovice("u_new");
  t.projects.joinNovice(OWNER_UID);
  assert.equal(t.projects.workspace(NOVICE_WORKSPACE_ID)?.createProject, "none");
  assert.equal(t.projects.workspaceRole(NOVICE_WORKSPACE_ID, OWNER_UID), "admin");
  assert.equal(t.projects.workspaceRole(NOVICE_WORKSPACE_ID, "u_new"), "member");
});

test("迁移: 旧域的群平铺进我的项目, 之后删掉 chatFolders, 每个账号看到的群不变, 可重跑", async () => {
  const ids = ["u_a", "u_b"];
  const t = chatCore(ids);
  t.rooms.add("g1", "u_a", "member");
  t.rooms.add("g2", "u_a", "admin");
  t.rooms.add("g2", "u_b", "member");
  let settings: Record<string, unknown> = { [SETTING_CHAT_FOLDERS]: [{ name: "工作", groups: ["g1", "g3", dmChannel("u_a", "u_b")] }, { name: "x", groups: ["g1"] }], tz: "Asia/Shanghai" };
  const config = { settings: async () => settings, patchSettings: async (p: Record<string, unknown>) => ((settings = Object.fromEntries(Object.entries({ ...settings, ...p }).filter(([, v]) => v !== null))), settings) };
  const users = () => [OWNER_UID, ...ids].map((id) => ({ id, role: id === OWNER_UID ? "owner" : "member" }));
  const run = (who: typeof users) => migrateProjects({ projects: t.projects, config: config as never, chats: t.chats }, t.sql, (fn) => fn(), who);
  const seen = () => Object.fromEntries(ids.map((u) => [u, t.rooms.roomsOf(u).map((m) => `${m.grp}|${m.role}`).sort()]));
  const before = seen();
  assert.equal(await run(() => []), false);
  assert.equal(await run(users), true);
  assert.deepEqual(seen(), before);
  assert.deepEqual(t.rooms.members("g1").map((m) => m.member), ["u_a"]);
  assert.equal(t.projects.projectOf("g1"), MY_PROJECT_ID);
  assert.equal(t.projects.projectOf("g3"), MY_PROJECT_ID);
  assert.equal(t.projects.project(MY_PROJECT_ID)?.access, "invite");
  assert.equal(t.projects.canSee("u_a", MY_PROJECT_ID), false);
  assert.equal(t.projects.workspaceRole(NOVICE_WORKSPACE_ID, OWNER_UID), "admin");
  assert.equal(t.projects.workspaceRole(NOVICE_WORKSPACE_ID, "u_b"), "member");
  assert.deepEqual(Object.keys(settings), ["tz"]);
  settings = { ...settings, [SETTING_CHAT_FOLDERS]: [{ name: "旧端写回", groups: ["g2"] }] };
  assert.equal(await run(users), false);
  assert.deepEqual(Object.keys(settings), ["tz"]);
});

test("迁移都做完后的唤醒 (#1000): 不读账号表, 不扫群资料回填; 回填交给每日清理", async () => {
  const t = chatCore(["u_a"]);
  let settings: Record<string, unknown> = {};
  const config = { settings: async () => settings, patchSettings: async (p: Record<string, unknown>) => ((settings = { ...settings, ...p }), settings) };
  let reads = 0;
  const users = () => (reads++, [OWNER_UID, "u_a"].map((id) => ({ id, role: id === OWNER_UID ? "owner" : "member" })));
  const run = () => migrateProjects({ projects: t.projects, config: config as never, chats: t.chats }, t.sql, (fn) => fn(), users);
  assert.equal(await run(), true);
  assert.equal(reads, 1);
  t.chats.replaceChat({ channel: "loose", updated: 1 });
  assert.equal(await run(), false);
  assert.equal(reads, 1);
  assert.equal(t.projects.placeOf("loose"), null);
  assert.deepEqual(homeOrphans({ chats: t.chats, projects: t.projects }), ["loose"]);
  assert.equal(t.projects.projectOf("loose"), MY_PROJECT_ID);
});

// #1977: 已在项目里的人再发言什么都不变, 不排项目帧定时器 (改前主人颁的令牌每条 ctx send / 回调 / 回执都走 joinOnSend: 主人不是群成员行, 每次排 400 毫秒定时器撑醒主 Hub, 再给主人发一帧一样的项目)
test("已在项目里再发言: 不排项目帧定时器, 不重发项目帧; 第一次发言照旧加入并推增量", async () => {
  const t = setup("workspace");
  const feed = t.core.projectFeed as unknown as { timer: unknown; flush(): Promise<void> };
  const ws = t.connect({ uid: "u_in", member: true });
  const own = t.connect({ uid: OWNER_UID });
  const frames = (w: typeof ws) => w.frames.filter((f) => f.t === "projects").length;
  await t.post("u_in");
  assert.ok(feed.timer, "第一次发言加入项目, 排增量");
  await feed.flush();
  assert.equal(frames(ws), 1, "加入时推一帧");
  t.projects.joinProject("j:p", OWNER_UID, "member");
  const before = frames(own);
  for (let i = 0; i < 5; i++) joinOnSend(t.core, GRP, OWNER_UID);
  for (let i = 0; i < 5; i++) joinOnSend(t.core, GRP, "u_in");
  assert.equal(feed.timer, null, "已在项目里: 不排定时器");
  await feed.flush();
  assert.equal(frames(own), before, "不重发一样的项目帧");
  assert.equal(frames(ws), 1);
});
