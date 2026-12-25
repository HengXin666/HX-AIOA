import assert from "node:assert/strict";
import { test } from "node:test";
import { REPO_SOURCES, type Project, type Workspace } from "@hx-aioa/protocol";
import { ProjectStore } from "../src/projects/store";
import { memSql } from "./sql";

// #1510: 读权限判定 (ctx/access.ts) 问的项目, 工作区, 工作区身份, 项目身份按键走内存; 写了立刻作废, 不靠过期时间

const OWNER = "u_owner";
const SRC = REPO_SOURCES[0];
const WS: Workspace = { id: "w:a", name: "A", createProject: "anyone", builtin: false, ord: 1 };
const PROJ: Project = { id: "j:p", workspace: WS.id, name: "P", access: "workspace", status: "active", createdBy: OWNER, created: 1, ord: 0 };

// 数一下真正打到库上的 SELECT (同 do-reads.test.ts 的 #1281 写法)
function counted() {
  const raw = memSql();
  const seen: string[] = [];
  const sql = { exec: (q: string, ...a: SqlStorageValue[]) => (seen.push(q), raw.exec(q, ...a)) } as unknown as SqlStorage;
  return { sql, reads: () => seen.splice(0).filter((q) => /^\s*SELECT/i.test(q)).length };
}

function setup() {
  const c = counted();
  const s = new ProjectStore(c.sql, () => OWNER);
  s.ensureWorkspace(WS);
  s.ensureProject(PROJ);
  s.place("g1", PROJ.id, 0);
  s.setWorkspaceMember(WS.id, "u_a", "member");
  s.setProjectMember(PROJ.id, "u_b", "member");
  c.reads();
  return { ...c, s };
}

// 一次读判定会问到的那些 (canSeeChat → canSee → project + viewer)
const judge = (s: ProjectStore, uids: string[]) => uids.map((u) => [s.canSeeChat(u, "g1"), s.canSee(u, PROJ.id), s.workspace(WS.id)?.id, s.workspaceRole(WS.id, u), s.projectRole(PROJ.id, u)]);

test("同一唤醒里反复判定只在第一次按键查库, 没有的也留 (#1510)", () => {
  const { s, reads } = setup();
  const uids = ["u_a", "u_b", "u_c", OWNER];
  const first = judge(s, uids);
  const cold = reads();
  assert.ok(cold > 0);
  for (let i = 0; i < 30; i++) assert.deepEqual(judge(s, uids), first);
  assert.equal(reads(), 0, "之后 project / workspace / workspace_member / project_member 都不再打库");
  assert.equal(s.project("j:nope"), null);
  assert.equal(s.project("j:nope"), null);
  assert.equal(reads(), 1, "不存在的项目也只查一次");
  assert.deepEqual(first.map((x) => x[0]), [true, true, false, true], "工作区成员, 项目成员, 外人, 主人");
});

test("权限写入后下一次判定立刻是新值 (#1510)", () => {
  const { s } = setup();
  assert.equal(s.canSeeChat("u_c", "g1"), false);
  s.setWorkspaceMember(WS.id, "u_c", "member");
  assert.equal(s.canSeeChat("u_c", "g1"), true, "进工作区");
  assert.equal(s.workspaceRole(WS.id, "u_c"), "member");
  s.setWorkspaceMember(WS.id, "u_c", "admin");
  assert.equal(s.workspaceRole(WS.id, "u_c"), "admin", "改身份");
  s.leaveWorkspace(WS.id, "u_c");
  assert.equal(s.canSeeChat("u_c", "g1"), false, "出工作区");
  s.joinWorkspace(WS.id, "u_c", "member");
  assert.equal(s.canSeeChat("u_c", "g1"), true, "joinWorkspace");
  s.patchProject(PROJ.id, { access: "invite" });
  assert.equal(s.canSeeChat("u_a", "g1"), false, "项目改成仅邀请");
  assert.equal(s.canSeeChat("u_b", "g1"), true, "项目成员照旧");
  s.leaveProject(PROJ.id, "u_b");
  assert.equal(s.canSeeChat("u_b", "g1"), false, "退项目");
  s.joinProject(PROJ.id, "u_b", "member");
  assert.equal(s.projectRole(PROJ.id, "u_b"), "member", "进项目");
  s.forget("u_b");
  assert.equal(s.projectRole(PROJ.id, "u_b"), undefined, "删号");
  s.setProjectRepo(PROJ.id, { url: "https://github.com/o/r", from: SRC });
  assert.equal(s.project(PROJ.id)?.repoInherit?.url, "https://github.com/o/r", "项目仓库");
  s.patchWorkspace(WS.id, { name: "A2" });
  assert.equal(s.workspace(WS.id)?.name, "A2", "工作区改名");
  s.deleteProject(PROJ.id);
  assert.equal(s.project(PROJ.id), null, "删项目");
  assert.equal(s.canSeeChat("u_c", "g1"), false);
  s.deleteWorkspace(WS.id);
  assert.equal(s.workspace(WS.id), null, "删工作区");
  assert.equal(s.workspaceRole(WS.id, "u_c"), undefined);
});

test("没写到行的写入不作废; 返回副本, 调用方改了不污染 (#1510)", () => {
  const { s, reads } = setup();
  judge(s, ["u_a"]);
  reads();
  s.ensureWorkspace(WS);
  s.ensureProject(PROJ);
  s.joinWorkspace(WS.id, "u_a", "member");
  judge(s, ["u_a"]);
  assert.equal(reads(), 0, "已存在的 ensure / 不升级的 join 不重读");
  s.project(PROJ.id)!.name = "改了";
  s.workspace(WS.id)!.name = "改了";
  assert.equal(s.project(PROJ.id)?.name, "P");
  assert.equal(s.workspace(WS.id)?.name, "A");
  const fresh = new ProjectStore(memSql(), () => OWNER);
  assert.equal(fresh.project(PROJ.id), null, "实例之间互不影响");
});
