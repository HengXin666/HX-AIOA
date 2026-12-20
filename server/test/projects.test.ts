import assert from "node:assert/strict";
import { test } from "node:test";

const P = await import("@hx-aioa/protocol");
const { canSee, canCreateProject, createOption, canManageProject, effectiveNotify, notifyOf, notifyModeOf, pushNotifies, parseNotifyPut, checkPlace, checkPlaces, checkDomain, projectOfChat, parseProjectStars, domainTarget, DM_PROJECT_ID, NOVICE_WORKSPACE_ID, MAX_PROJECT_STARS } = P;

// 项目模型 (#259): 可见性, 建项目, 提醒判定, 位置校验
const proj = (access: "public" | "workspace" | "invite", status: "active" | "pending" = "active") => ({ access, status, createdBy: "a" });

test("canSee: 按身份与 access 判定", () => {
  assert.equal(canSee(proj("public"), { uid: "x" }), true);
  assert.equal(canSee(proj("workspace"), { uid: "x" }), false);
  assert.equal(canSee(proj("workspace"), { uid: "x", ws: "member" }), true);
  assert.equal(canSee(proj("invite"), { uid: "x", ws: "member" }), false);
  assert.equal(canSee(proj("invite"), { uid: "x", role: "member" }), true);
  assert.equal(canSee(proj("invite"), { uid: "x", ws: "admin" }), true);
  assert.equal(canSee(proj("invite"), { uid: "x", sys: true }), true);
});

test("canSee: 待审批只有发起人与管理员看得到", () => {
  assert.equal(canSee(proj("public", "pending"), { uid: "x", role: "member" }), false);
  assert.equal(canSee(proj("public", "pending"), { uid: "a" }), true);
  assert.equal(canSee(proj("public", "pending"), { uid: "x", ws: "admin" }), true);
});

test("canCreateProject: 四档与系统管理员", () => {
  assert.equal(canCreateProject({ createProject: "anyone" }, "member"), "active");
  assert.equal(canCreateProject({ createProject: "anyone" }, undefined), null);
  assert.equal(canCreateProject({ createProject: "approval" }, "member"), "pending");
  assert.equal(canCreateProject({ createProject: "approval" }, "admin"), "active");
  assert.equal(canCreateProject({ createProject: "admin" }, "member"), null);
  assert.equal(canCreateProject({ createProject: "admin" }, undefined, true), "active");
  assert.equal(canCreateProject({ createProject: "none" }, "admin", true), null);
  assert.equal(canCreateProject({ id: NOVICE_WORKSPACE_ID, createProject: "anyone" }, "admin", true), null);
});

test("createOption: 新手村 no, 管理员 direct, 成员按 createProject, 不在工作区 no", () => {
  const novice = { id: NOVICE_WORKSPACE_ID, createProject: "none" as const };
  assert.equal(createOption(novice, "admin", true), "no");
  assert.equal(createOption({ ...novice, createProject: "anyone" }, "admin", true), "no");
  assert.equal(createOption({ id: "w1", createProject: "admin" }, undefined, true), "direct");
  assert.equal(createOption({ id: "w1", createProject: "admin" }, "admin"), "direct");
  assert.equal(createOption({ id: "w1", createProject: "anyone" }, "member"), "direct");
  assert.equal(createOption({ id: "w1", createProject: "approval" }, "member"), "approval");
  assert.equal(createOption({ id: "w1", createProject: "admin" }, "member"), "no");
  assert.equal(createOption({ id: "w1", createProject: "anyone" }, undefined), "no");
});

test("canManageProject: 系统管理员, 工作区管理员, 项目管理员", () => {
  assert.equal(canManageProject({ uid: "x", sys: true }), true);
  assert.equal(canManageProject({ uid: "x", ws: "admin" }), true);
  assert.equal(canManageProject({ uid: "x", role: "admin" }), true);
  assert.equal(canManageProject({ uid: "x", ws: "member", role: "member" }), false);
  assert.equal(canManageProject({ uid: "x" }), false);
});

const me = { uid: "me", agents: new Set(["src-bot"]) };
const none = { modes: {} };

test("notifyOf: 默认只推 @ 我与我的 Agent, 自己发的不推", () => {
  assert.equal(notifyOf({ channel: "1", by: "b" }, me, none), false);
  assert.equal(notifyOf({ channel: "1", by: "b", mentions: ["me"] }, me, none), true);
  assert.equal(notifyOf({ channel: "1", by: "b", mentions: ["all"] }, me, none), true);
  assert.equal(notifyOf({ channel: "1", src: "src-bot" }, me, none), true);
  assert.equal(notifyOf({ channel: "1", src: "src-other" }, me, none), false);
  assert.equal(notifyOf({ channel: "1", by: "me", mentions: ["me"] }, me, { all: true, modes: {} }), false);
});

test("notifyOf: 群 > 域 > 全局", () => {
  const d = domainTarget("d1");
  assert.equal(notifyOf({ channel: "1", domain: "d1", by: "b" }, me, { all: true, modes: {} }), true);
  assert.equal(notifyOf({ channel: "1", domain: "d1", by: "b" }, me, { all: true, modes: { [d]: "mute" } }), false);
  assert.equal(notifyOf({ channel: "1", domain: "d1", by: "b" }, me, { modes: { [d]: "mute", "1": "all" } }), true);
  assert.equal(notifyModeOf({ channel: "1", domain: "d1" }, { all: true, modes: { [d]: "all", "1": "default" } }), "default");
  assert.equal(notifyModeOf({ channel: "2", domain: "d1" }, { modes: { [d]: "all" } }), "all");
});

test("effectiveNotify: 显式 default 盖住上一级, 没设跟上一级", () => {
  assert.equal(effectiveNotify("default", "mute", true), "default");
  assert.equal(effectiveNotify(undefined, "default", true), "default");
  assert.equal(effectiveNotify(undefined, "mute", true), "mute");
  assert.equal(effectiveNotify(undefined, undefined, true), "all");
  assert.equal(effectiveNotify(undefined, undefined, false), "default");
  assert.equal(effectiveNotify("all", undefined, false), "all");
});

test("notifyOf: 免打扰时什么都不推, @ 我与 @全体也不推", () => {
  const muted = { modes: { "1": "mute" as const } };
  assert.equal(notifyOf({ channel: "1", by: "b", mentions: ["me"] }, me, muted), false);
  assert.equal(notifyOf({ channel: "1", by: "b", mentions: ["all"] }, me, muted), false);
  assert.equal(notifyOf({ channel: "1", by: "b" }, me, muted), false);
  assert.equal(notifyOf({ channel: "1", src: "src-bot" }, me, muted), false);
});

test("notifyOf: 单聊没免打扰每条都推; 免打扰 @ 我与 @全体也不推; 自己发的不推", () => {
  const dm = "dm:b:me";
  const muted = { modes: { [dm]: "mute" as const } };
  assert.equal(notifyOf({ channel: dm, by: "b" }, me, none), true);
  assert.equal(notifyOf({ channel: dm, by: "b" }, me, muted), false);
  assert.equal(notifyOf({ channel: dm, by: "b", mentions: ["me"] }, me, muted), false);
  assert.equal(notifyOf({ channel: dm, by: "b", mentions: ["all"] }, me, muted), false);
  assert.equal(notifyOf({ channel: dm, by: "me" }, me, none), false);
  assert.equal(notifyOf({ channel: dm, by: "me" }, me, { all: true, modes: {} }), false);
});

test("pushNotifies: 推送源在群里按模式; 默认推 need_me 与定时提醒, 免打扰只推定时提醒, 全部提醒都推", () => {
  const msg = (priority: "need_me" | "happening" | "worth_reading", remind = false) => ({ channel: "GitHub", domain: "d1", priority, remind });
  assert.equal(pushNotifies(msg("happening"), none), false);
  assert.equal(pushNotifies(msg("worth_reading"), none), false);
  assert.equal(pushNotifies(msg("need_me"), none), true);
  assert.equal(pushNotifies(msg("happening", true), none), true);
  const muted = { modes: { [domainTarget("d1")]: "mute" as const } };
  assert.equal(pushNotifies(msg("need_me"), muted), false);
  assert.equal(pushNotifies(msg("happening", true), muted), true);
  assert.equal(pushNotifies(msg("worth_reading"), { all: true, modes: {} }), true);
  assert.equal(pushNotifies(msg("worth_reading"), { all: true, modes: { GitHub: "default" as const } }), false);
});

test("parseNotifyPut: 群或域, mode 为 null 是清除", () => {
  assert.deepEqual(parseNotifyPut({ target: "1", mode: "mute" }), { target: "1", mode: "mute" });
  assert.deepEqual(parseNotifyPut({ target: "d:x", mode: null }), { target: "d:x", mode: null });
  assert.equal(typeof parseNotifyPut({ target: "1", mode: "loud" }), "string");
  assert.equal(typeof parseNotifyPut({ target: "d:", mode: "all" }), "string");
  assert.equal(typeof parseNotifyPut({ mode: "all" }), "string");
});

const domains: Record<string, { project: string }> = { d1: { project: "p1" }, d2: { project: "p2" } };
const domainOf = (id: string) => domains[id];

test("位置校验: 单聊, 私聊项目, 域属于项目, 群只在一处", () => {
  assert.match(String(checkPlace({ channel: "dm:a:b", project: "p1" }, domainOf)), /单聊/);
  assert.match(String(checkPlace({ channel: "1", project: DM_PROJECT_ID }, domainOf)), /私聊/);
  assert.match(String(checkPlace({ channel: "1", project: "p1", domain: "d2" }, domainOf)), /不属于/);
  assert.match(String(checkPlace({ channel: "1", project: "p1", domain: "d9" }, domainOf)), /不存在/);
  assert.equal(checkPlace({ channel: "1", project: "p1", domain: "d1" }, domainOf), null);
  assert.equal(checkPlace({ channel: "1", project: "p1" }, domainOf), null);
  assert.equal(checkDomain({ project: "p1" }, "p1"), null);
  const two = [{ channel: "1", project: "p1", ord: 0 }, { channel: "1", project: "p2", ord: 1 }];
  assert.match(String(checkPlaces(two, domainOf)), /一处/);
  assert.equal(checkPlaces([{ channel: "1", project: "p1", domain: "d1", ord: 0 }, { channel: "2", project: "p2", ord: 0 }], domainOf), null);
});

test("projectOfChat: 单聊归私聊项目, 无位置为未归类", () => {
  assert.equal(projectOfChat("dm:a:b", { project: "p1" }), DM_PROJECT_ID);
  assert.equal(projectOfChat("1"), null);
  assert.equal(projectOfChat("1", { project: "p1" }), "p1");
});

test("parseProjectStars: 形状校验与去重", () => {
  assert.deepEqual(parseProjectStars([]), []);
  assert.match(String(parseProjectStars({ projects: [] })), /数组/);
  assert.match(String(parseProjectStars([{ k: "plugin", id: "x" }])), /k 必须/);
  assert.match(String(parseProjectStars([{ k: "chat", id: "" }])), /id/);
  assert.match(String(parseProjectStars(["p1"])), /k 必须/);
  const stars = [{ k: "project", id: "p1" }, { k: "project", id: "p1" }, { k: "domain", id: "p1" }, { k: "chat", id: "1" }];
  assert.deepEqual(parseProjectStars(stars), [{ k: "project", id: "p1" }, { k: "domain", id: "p1" }, { k: "chat", id: "1" }]);
  const many = Array.from({ length: MAX_PROJECT_STARS + 1 }, (_, i) => ({ k: "chat", id: String(i) }));
  assert.match(String(parseProjectStars(many)), /最多/);
  assert.equal((parseProjectStars([...many.slice(0, MAX_PROJECT_STARS), many[0]]) as unknown[]).length, MAX_PROJECT_STARS);
});
