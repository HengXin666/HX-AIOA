import { CREATE_PROJECT_MODES, type CreateProjectMode, type PlaceView, type ProjectAccess, type ProjectRole, type ProjectView, type ProjectsView, type WorkspaceRole, type WorkspaceView } from "@hx-aioa/protocol";

// 管理页 (#348) 的纯逻辑: 入口只看服务端给的 manage / create / role, 不自己推算权限; 自测 admin.check.ts

export type Choice<V extends string> = { value: V; label: string; hint?: string };
export type Member = { member: string; role: ProjectRole; joined: number };
export type MemberAction = { kind: "role"; role: ProjectRole; label: string } | { kind: "remove"; label: string };
export type WorkspaceSummary = { workspace: WorkspaceView; projects: number; pending: number };
// 移动群的目标: domain 为空 = 直接放在项目下
export type ChatTarget = { domain?: string; label: string };

export const APPROVAL_HINT = "需工作区管理员审批";
export const NO_DOMAIN_LABEL = "不放进域";
export const LOOSE_LABEL = "项目下";

export const ACCESS_CHOICES: Choice<ProjectAccess>[] = [
  { value: "public", label: "公开", hint: "本实例所有账号都能看到并进入" },
  { value: "workspace", label: "工作区内", hint: "所在工作区的人能看到并进入" },
  { value: "invite", label: "邀请制", hint: "只有项目成员看得到" },
];
const CREATE_MODE_CHOICES: Record<CreateProjectMode, Choice<CreateProjectMode>> = {
  anyone: { value: "anyone", label: "所有成员", hint: "成员建了直接生效" },
  approval: { value: "approval", label: "成员需审批", hint: "成员建的项目等管理员通过" },
  admin: { value: "admin", label: "只有管理员", hint: "成员看不到新建入口" },
  none: { value: "none", label: "谁都不能建", hint: "新手村固定这样" },
};
// none 只属于新手村, 普通工作区不能选
export const CREATE_MODE_MENU: Choice<CreateProjectMode>[] = CREATE_PROJECT_MODES.filter((m) => m !== "none").map((m) => CREATE_MODE_CHOICES[m]);
export const PROJECT_ROLES: Choice<ProjectRole>[] = [
  { value: "member", label: "成员", hint: "读写项目下所有域和群" },
  { value: "admin", label: "项目管理员", hint: "还能拉人, 建域, 移动群, 改设置" },
];
export const WORKSPACE_ROLES: Choice<WorkspaceRole>[] = [
  { value: "member", label: "成员", hint: "能在这个工作区里看项目, 按规则建项目" },
  { value: "admin", label: "工作区管理员", hint: "管理本工作区全部项目, 审批建项目" },
];

export const labelOf = <V extends string>(list: readonly Choice<V>[], v: V | undefined): string => list.find((c) => c.value === v)?.label ?? "";
export const createModeLabel = (m: CreateProjectMode | undefined): string => (m ? CREATE_MODE_CHOICES[m].label : "");

const byOrd = <T extends { ord: number; name: string }>(a: T, b: T) => a.ord - b.ord || a.name.localeCompare(b.name);
const sortedWorkspaces = (view: ProjectsView) => [...view.workspaces].sort(byOrd);

/** 新建项目能选的工作区: 服务端说我能建的 (create 不是 no)。 */
export const creatableWorkspaces = (view: ProjectsView): WorkspaceView[] => sortedWorkspaces(view).filter((w) => w.create !== "no");

/** 新建项目弹层默认选哪个: 指定的能建就用它, 否则第一个能直接建的, 再否则第一个。 */
export function defaultWorkspace(view: ProjectsView, wanted?: string): WorkspaceView | undefined {
  const list = creatableWorkspaces(view);
  return list.find((w) => w.id === wanted) ?? list.find((w) => w.create === "direct") ?? list[0];
}

export const createHint = (w: WorkspaceView | undefined): string | undefined => (w?.create === "approval" ? APPROVAL_HINT : undefined);

/** 我管理的工作区, 带项目数与待审批数 (待审批不算进项目数)。 */
export function workspaceSummaries(view: ProjectsView): WorkspaceSummary[] {
  return sortedWorkspaces(view)
    .filter((w) => w.manage)
    .map((workspace) => {
      const mine = view.projects.filter((p) => p.workspace === workspace.id && !p.builtin);
      const pending = mine.filter((p) => p.status === "pending").length;
      return { workspace, projects: mine.length - pending, pending };
    });
}

export const managesAnyWorkspace = (view: ProjectsView): boolean => view.workspaces.some((w) => w.manage);

export const pendingProjects = (view: ProjectsView, workspace: string): ProjectView[] =>
  view.projects.filter((p) => p.workspace === workspace && p.status === "pending").sort(byOrd);

/** 账号邀请能选的工作区: 我管理的, 新手村总在所以不列。 */
export const inviteWorkspaces = (view: ProjectsView): WorkspaceView[] => sortedWorkspaces(view).filter((w) => w.manage && !w.builtin);

/** 谁能新建项目: 服务端只在 manage 时给 createProject; 新手村固定 none, 不给改。 */
export const createModeEditable = (w: WorkspaceView): boolean => w.manage && w.createProject !== undefined && w.createProject !== "none";

/** 成员行的 ⋯ 菜单: 切身份 (只给另一个), 能移出时加 "移出"。 */
export function memberActions(role: ProjectRole, roles: readonly Choice<ProjectRole>[], removable: boolean): MemberAction[] {
  const out: MemberAction[] = roles.filter((r) => r.value !== role).map((r) => ({ kind: "role", role: r.value, label: `设为${r.label}` }));
  return removable ? [...out, { kind: "remove", label: "移出" }] : out;
}

const ROLE_RANK: Record<ProjectRole, number> = { admin: 0, member: 1 };
const isRole = (v: unknown): v is ProjectRole => v === "admin" || v === "member";

/** { members: [{ member, role, joined }] }: 坏条目丢掉, 管理员在前, 同身份按加入时间。 */
export function parseMembers(raw: unknown): Member[] {
  const list = typeof raw === "object" && raw !== null ? (raw as { members?: unknown }).members : undefined;
  if (!Array.isArray(list)) return [];
  return list
    .filter((m): m is Member => typeof m === "object" && m !== null && typeof m.member === "string" && isRole(m.role))
    .map((m) => ({ member: m.member, role: m.role, joined: typeof m.joined === "number" ? m.joined : 0 }))
    .sort((a, b) => ROLE_RANK[a.role] - ROLE_RANK[b.role] || a.joined - b.joined);
}

/** 本项目的群, 按 ord; 只读这个项目自己的 chats, 别的项目的群不会出现。 */
export const projectChats = (p: ProjectView): PlaceView[] => [...p.chats].sort((a, b) => a.ord - b.ord);
export const projectDomains = (p: ProjectView) => [...p.domains].sort((a, b) => a.ord - b.ord || a.name.localeCompare(b.name));

/** 移动群的目标: 本项目的域, 最后是不放进域。 */
export const moveTargets = (p: ProjectView): ChatTarget[] => [...projectDomains(p).map((d) => ({ domain: d.id, label: d.name })), { label: NO_DOMAIN_LABEL }];

/** 群现在在哪: 域名, 或 "项目下"。 */
export const placeLabel = (p: ProjectView, place: PlaceView): string => (place.domain ? (p.domains.find((d) => d.id === place.domain)?.name ?? LOOSE_LABEL) : LOOSE_LABEL);

/** 每个域里几个群。 */
export function domainCounts(p: ProjectView): ReadonlyMap<string, number> {
  const out = new Map<string, number>();
  for (const c of p.chats) if (c.domain) out.set(c.domain, (out.get(c.domain) ?? 0) + 1);
  return out;
}

export const workspaceName = (view: ProjectsView, id: string): string => view.workspaces.find((w) => w.id === id)?.name ?? id;

/** 名字: 去掉首尾空白; 空返回 null。 */
export const cleanName = (s: string): string | null => s.trim() || null;
