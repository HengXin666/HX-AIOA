import assert from "node:assert/strict";
import { test } from "node:test";
import { NOTICE_SOURCE_ID, SYSTEM_CHANNEL, selfChannel, type Envelope } from "@hx-aioa/protocol";
import { ownerFeed } from "../src/room-access";
import { OWNER_UID } from "./chat-core";
import { TEAM, projectCore } from "./project-kit";

// 审批卡进审批人自己的收件箱 (#1743): 母号是 "系统通知" 群, 子号是 self:<uid>:system
const box = (uid: string) => (uid === OWNER_UID ? SYSTEM_CHANNEL : selfChannel(uid, SYSTEM_CHANNEL));
const card = (t: ReturnType<typeof projectCore>, uid: string): Envelope | undefined =>
  t.store
    .since(0, 100)
    .filter((e) => e.channel === box(uid) && e.source.id === NOTICE_SOURCE_ID)
    .pop();
const title = (e: Envelope | undefined) => (e && e.kind === "event" ? e.data.title : "");

async function pendingProject(name = "新项目") {
  const t = projectCore();
  await t.req("u_wa", "PATCH", `/workspaces/${TEAM}`, { createProject: "approval" });
  const p = await t.project("u_in", { name });
  return { t, p };
}

test("成员发起待审批项目: 工作区管理员自己的通知群收到协作道的待审批卡, 发起人与别的成员不收, 有工作区管理员时母号不收", async () => {
  const { t } = await pendingProject("前端重构");
  const c = card(t, "u_wa");
  assert.ok(c, "工作区管理员收到卡");
  assert.equal(c.priority, "need_me");
  assert.equal(c.by, "u_in", "卡算成员发起的, 归铃铛协作道");
  assert.ok(title(c).includes("前端重构"));
  assert.ok(!c.resolved);
  assert.equal(t.rooms.member(box("u_wa"), "u_wa")?.role, "member");
  assert.deepEqual(c.route?.channels, ["ws"], "子号只走长连");
  for (const u of ["u_in", "u_in2", "u_out", OWNER_UID]) assert.equal(card(t, u), undefined, `${u} 不收`);
});

test("通过: 同一张卡原地改成已通过并闭环, 不再留在铃铛", async () => {
  const { t, p } = await pendingProject();
  const before = card(t, "u_wa")!;
  assert.equal((await t.req("u_wa", "POST", `/projects/${p}/approve`)).status, 200);
  const after = t.store.get(before.id)!;
  assert.equal(after.resolved, true);
  assert.ok(title(after).includes("已通过"));
  assert.equal(after.channel, box("u_wa"));
});

test("驳回与发起人撤回: 卡闭环并写明结果", async () => {
  const { t, p } = await pendingProject();
  const id = card(t, "u_wa")!.id;
  assert.equal((await t.req("u_wa", "DELETE", `/projects/${p}/approve`)).status, 200);
  assert.equal(t.store.get(id)?.resolved, true);
  assert.ok(title(t.store.get(id)!).includes("已驳回"));
  const q = await t.project("u_in", {});
  const id2 = card(t, "u_wa")!.id;
  assert.notEqual(id2, id);
  assert.equal((await t.req("u_in", "DELETE", `/projects/${q}`)).status, 200);
  assert.equal(t.store.get(id2)?.resolved, true);
  assert.ok(title(t.store.get(id2)!).includes("已撤回"));
});

test("工作区没有管理员时卡给系统管理员, 走母号的推送通道", async () => {
  const t = projectCore();
  await t.req("u_wa", "PATCH", `/workspaces/${TEAM}`, { createProject: "approval" });
  t.projects.leaveWorkspace(TEAM, "u_wa");
  await t.project("u_in", {});
  const c = card(t, OWNER_UID);
  assert.ok(c, "母号收到卡");
  assert.ok(c.route?.channels.includes("webpush"));
});

test("直接建成的项目不发卡", async () => {
  const t = projectCore();
  await t.project("u_in", {});
  assert.equal(t.store.since(0, 100).filter((e) => e.priority === "need_me").length, 0);
});

test("母号的总览不含别的账号自己的通知群", async () => {
  const { t } = await pendingProject();
  const evs = t.store.since(0, 100);
  assert.ok(evs.some((e) => e.channel === box("u_wa")));
  assert.ok(!ownerFeed(t.core, evs).some((e) => e.channel === box("u_wa")));
});
