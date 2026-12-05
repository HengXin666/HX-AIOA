import type { ChatPlace, CreateProjectMode, ProjectAccess, ProjectRole, ProjectView, Workspace, WorkspaceRole } from "@hx-aioa/protocol";
import { api, fill } from "../../core/auth";
import {
  PATH_CHAT_PLACE,
  PATH_PROJECT,
  PATH_PROJECT_APPROVE,
  PATH_PROJECT_DOMAIN,
  PATH_PROJECT_DOMAINS,
  PATH_PROJECT_INVITES,
  PATH_PROJECT_JOIN,
  PATH_PROJECT_MEMBER,
  PATH_PROJECT_MEMBERS,
  PATH_PROJECTS,
  PATH_WORKSPACE,
  PATH_WORKSPACE_MEMBER,
  PATH_WORKSPACE_MEMBERS,
  PATH_WORKSPACES,
  PROJECTS_FRAME,
} from "../../core/projects-const";
import { projects } from "../../core/projects";
import { inviteOf, type ProjectInvite } from "../../core/project-invite";
import { parseMembers, type Member } from "./admin-model";

// 建项目, 审批, 项目设置, 工作区管理 (#348) 的接口; 返回的项目先收进本地, 之后的 projects 帧同样整条替换
const POST = "POST";
const PATCH = "PATCH";
const PUT = "PUT";
const DELETE = "DELETE";
const send = <T>(path: string, method: string, body?: unknown) => api<T>(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

const upsert = (p: ProjectView | undefined): ProjectView | undefined => {
  if (p) projects.receive({ t: PROJECTS_FRAME, upsert: { projects: [p] } });
  return p;
};
const dropProject = (id: string) => projects.receive({ t: PROJECTS_FRAME, remove: { projects: [id] } });
const project = async (r: Promise<{ project?: ProjectView }>) => upsert((await r).project);
const members = async (r: Promise<unknown>): Promise<Member[]> => parseMembers(await r);

export const createProject = (workspace: string, name: string, access: ProjectAccess) => project(send(PATH_PROJECTS, POST, { workspace, name, access }));
export const patchProject = (id: string, p: { name?: string; access?: ProjectAccess; icon?: string | null }) => project(send(fill(PATH_PROJECT, id), PATCH, p));
export async function deleteProject(id: string): Promise<void> {
  await send(fill(PATH_PROJECT, id), DELETE);
  dropProject(id);
}
export const approveProject = (id: string) => project(send(fill(PATH_PROJECT_APPROVE, id), POST));
export async function rejectProject(id: string): Promise<void> {
  await send(fill(PATH_PROJECT_APPROVE, id), DELETE);
  dropProject(id);
}

/** 生成项目邀请码 (码只返回这一次, 库里只存哈希); 凭码加入后项目收进本地。 */
export async function createProjectInvite(id: string): Promise<ProjectInvite> {
  const inv = inviteOf(await send(fill(PATH_PROJECT_INVITES, id), POST));
  if (!inv) throw new Error("邀请码没生成");
  return inv;
}
export const joinProject = (id: string, code: string) => project(send(fill(PATH_PROJECT_JOIN, id), POST, { code }));

export const projectMembers = (id: string) => members(api(fill(PATH_PROJECT_MEMBERS, id)));
export const addProjectMember = (id: string, user: string, role: ProjectRole) => members(send(fill(PATH_PROJECT_MEMBERS, id), POST, { user, role }));
export const setProjectRole = (id: string, uid: string, role: ProjectRole) => members(send(fill(PATH_PROJECT_MEMBER, id, uid), PATCH, { role }));
export const removeProjectMember = (id: string, uid: string) => members(send(fill(PATH_PROJECT_MEMBER, id, uid), DELETE));

export async function addDomain(id: string, name: string): Promise<void> {
  await project(send(fill(PATH_PROJECT_DOMAINS, id), POST, { name }));
}
export const patchDomain = (id: string, domain: string, p: { name?: string; icon?: string | null }) => project(send(fill(PATH_PROJECT_DOMAIN, id, domain), PATCH, p));
export const renameDomain = (id: string, domain: string, name: string) => patchDomain(id, domain, { name });
export const deleteDomain = (id: string, domain: string) => project(send(fill(PATH_PROJECT_DOMAIN, id, domain), DELETE));

/** 只在本项目里挪: domain 为空 = 直接放在项目下; 新位置随 projects 帧回来。 */
export const moveChat = (channel: string, projectId: string, domain?: string) =>
  send<{ place: ChatPlace | null }>(fill(PATH_CHAT_PLACE, channel), PUT, { project: projectId, ...(domain ? { domain } : {}) });

const reloadProjects = () => projects.reload().catch(() => undefined);
export async function createWorkspace(name: string): Promise<Workspace | undefined> {
  const r = await send<{ workspace?: Workspace }>(PATH_WORKSPACES, POST, { name });
  await reloadProjects();
  return r.workspace;
}
export async function patchWorkspace(id: string, p: { name?: string; createProject?: CreateProjectMode; icon?: string | null }): Promise<void> {
  await send(fill(PATH_WORKSPACE, id), PATCH, p);
  await reloadProjects();
}
export async function deleteWorkspace(id: string): Promise<void> {
  await send(fill(PATH_WORKSPACE, id), DELETE);
  projects.receive({ t: PROJECTS_FRAME, remove: { workspaces: [id] } });
}
export const workspaceMembers = (id: string) => members(api(fill(PATH_WORKSPACE_MEMBERS, id)));
export const putWorkspaceMember = (id: string, user: string, role: WorkspaceRole) => members(send(fill(PATH_WORKSPACE_MEMBERS, id), PUT, { user, role }));
export const removeWorkspaceMember = (id: string, uid: string) => members(send(fill(PATH_WORKSPACE_MEMBER, id, uid), DELETE));
