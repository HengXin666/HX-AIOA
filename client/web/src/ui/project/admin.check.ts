// 管理页纯逻辑自测: node --import tsx client/web/src/ui/project/admin.check.ts (不进应用包)
import { NOVICE_WORKSPACE_ID, type ProjectView, type ProjectsView, type WorkspaceView } from "@hx-aioa/protocol";
import { MOCK_PROJECTS } from "../../core/projects-mock";
import {
  APPROVAL_HINT,
  CREATE_MODE_MENU,
  createHint,
  createModeEditable,
  creatableWorkspaces,
  defaultWorkspace,
  domainCounts,
  inviteWorkspaces,
  managesAnyWorkspace,
  memberActions,
  moveTargets,
  NO_DOMAIN_LABEL,
  parseMembers,
  pendingProjects,
  placeLabel,
  PROJECT_ROLES,
  projectChats,
  workspaceSummaries,
} from "./admin-model";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}

const ws = (id: string, extra: Partial<WorkspaceView>): WorkspaceView => ({ id, name: id, builtin: false, ord: 9, member: true, manage: false, create: "no", ...extra });
const DESIGN = ws("w:design", { name: "设计部", ord: 2, create: "approval" });
const VIEW: ProjectsView = { ...MOCK_PROJECTS, workspaces: [...MOCK_PROJECTS.workspaces, DESIGN] };
const product = MOCK_PROJECTS.projects.find((p) => p.id === "j:product") as ProjectView;

ok(creatableWorkspaces(VIEW).map((w) => w.id).join() === "w:hxoa,w:design", "新建项目只列 create 不是 no 的工作区, 新手村不在");
ok(defaultWorkspace(VIEW)?.id === "w:hxoa" && defaultWorkspace(VIEW, "w:design")?.id === "w:design" && defaultWorkspace(VIEW, NOVICE_WORKSPACE_ID)?.id === "w:hxoa", "默认工作区: 指定且能建就用, 否则第一个能直接建的");
ok(createHint(DESIGN) === APPROVAL_HINT && createHint(VIEW.workspaces[1]) === undefined, "create 为 approval 才提示审批");
ok(creatableWorkspaces({ ...VIEW, workspaces: [ws("w:x", { create: "no" })] }).length === 0, "全是 no 时没有可选的 (入口不出)");

const sum = workspaceSummaries(VIEW);
ok(sum.map((s) => s.workspace.id).join() === "w:hxoa", "工作区列表只列我管理的");
ok(sum[0]?.projects === 3 && sum[0]?.pending === 1, "项目数不含待审批, 待审批单独数");
ok(managesAnyWorkspace(VIEW) && !managesAnyWorkspace({ ...VIEW, workspaces: [DESIGN] }), "管理任一工作区才有工作区页");
ok(pendingProjects(VIEW, "w:hxoa").map((p) => p.id).join() === "j:ops", "待审批项目");
ok(inviteWorkspaces({ ...VIEW, workspaces: [{ ...VIEW.workspaces[0]!, manage: true }, ...VIEW.workspaces.slice(1)] }).map((w) => w.id).join() === "w:hxoa", "邀请可选: 我管理的, 新手村不列");

ok(createModeEditable(VIEW.workspaces[1]!), "管理的普通工作区能改谁能新建项目");
ok(!createModeEditable({ ...VIEW.workspaces[0]!, manage: true, createProject: "none" }), "新手村不给改");
ok(!createModeEditable({ ...VIEW.workspaces[1]!, manage: false, createProject: undefined }), "不管理不给改");
ok(!CREATE_MODE_MENU.some((c) => c.value === "none"), "菜单里没有 none");

const acts = (r: "admin" | "member", rm: boolean) => memberActions(r, PROJECT_ROLES, rm).map((a) => a.label).join();
ok(acts("member", true) === "设为项目管理员,移出" && acts("admin", true) === "设为成员,移出" && acts("admin", false) === "设为成员", "成员行菜单只给另一个身份, 能移出才有移出");

const ms = parseMembers({ members: [{ member: "b", role: "member", joined: 1 }, { member: "a", role: "admin", joined: 5 }, { member: 3 }, { member: "c", role: "owner" }] });
ok(ms.map((m) => m.member).join() === "a,b", "成员: 坏条目丢掉, 管理员在前");
ok(parseMembers(null).length === 0 && parseMembers({ members: "x" }).length === 0, "形状不对给空");

ok(projectChats(product).map((c) => c.channel).join() === "1001,1002,1003,1004", "移动群只列本项目的群");
const targets = moveTargets(product);
ok(targets.map((t) => t.label).join() === `需求,设计,${NO_DOMAIN_LABEL}` && targets.at(-1)?.domain === undefined, "移动目标: 本项目的域, 最后不放进域");
ok(placeLabel(product, product.chats[0]!) === "需求" && placeLabel(product, product.chats[3]!) === "项目下", "群现在的位置");
ok(domainCounts(product).get("d_req") === 2 && domainCounts(product).get("d_design") === 1, "每个域的群数");

console.log(`admin.check: ${n} 项通过`);
