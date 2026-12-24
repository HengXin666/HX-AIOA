import {
  DM_PROJECT_ID,
  DM_PROJECT_NAME,
  canManageProject,
  canSee,
  createOption,
  type Project,
  type ProjectView,
  type ProjectsView,
  type StarRef,
  type Workspace,
  type WorkspaceView,
} from "@hx-aioa/protocol";
import type { Core } from "../core";
import { ownerSeesRoom } from "../perm";
import { ROLE_ADMIN } from "./constants";

type Ctx = { core: Core; uid: string; sys: boolean; wsRoles: Map<string, "admin" | "member">; roles: Map<string, "admin" | "member"> };

function ctxOf(core: Core, uid: string): Ctx {
  const p = core.projects;
  return { core, uid, sys: p.isSys(uid), wsRoles: p.workspaceRoles(uid), roles: p.projectRoles(uid) };
}

function workspaceView(x: Ctx, w: Workspace): WorkspaceView {
  const role = x.wsRoles.get(w.id);
  const manage = x.sys || role === ROLE_ADMIN;
  return { id: w.id, name: w.name, builtin: w.builtin, ord: w.ord, ...(w.icon ? { icon: w.icon } : {}), member: role !== undefined, manage, create: createOption(w, role, x.sys), ...(manage ? { createProject: w.createProject } : {}) };
}

const viewerOf = (x: Ctx, p: Project) => ({ uid: x.uid, sys: x.sys, ws: x.wsRoles.get(p.workspace), role: x.roles.get(p.id) });

// 看不到的项目里有我在的群 (如我的项目里拉了我的群): 项目照样出现, 只列这些群, 群总有项目可归
function projectViews(x: Ctx, list: Project[]): ProjectView[] {
  const store = x.core.projects;
  const open = new Set(list.filter((p) => canSee(p, viewerOf(x, p))).map((p) => p.id));
  const rooms = x.sys ? new Set<string>() : new Set(x.core.rooms.roomsOf(x.uid).map((m) => m.grp));
  const shown = (c: { project: string; channel: string }) => open.has(c.project) || rooms.has(c.channel);
  const places = store.places(list.map((p) => p.id)).filter(shown);
  const seen = list.filter((p) => open.has(p.id) || places.some((c) => c.project === p.id));
  const ids = seen.map((p) => p.id);
  const modes = store.domainModes(x.uid);
  const domains = store.domains(ids).filter((d) => open.has(d.project) || places.some((c) => c.domain === d.id));
  return seen.map((p) => {
    const role = x.roles.get(p.id);
    const chats = places.filter((c) => c.project === p.id).map(({ project: _p, ...c }) => {
      if (role) return c;
      const meta = x.core.chats.chat(c.channel);
      return { ...c, ...(meta?.title ? { title: meta.title } : {}), ...(meta?.avatar ? { avatar: meta.avatar } : {}) };
    });
    const doms = domains.filter((d) => d.project === p.id).map(({ project: _p, ...d }) => {
      const notify = modes.get(d.id);
      return notify ? { ...d, notify } : d;
    });
    return { ...p, ...(role ? { role } : {}), manage: open.has(p.id) && canManageProject(viewerOf(x, p)), domains: doms, chats };
  });
}

// 私聊项目不存储: 单聊由客户端按 dm: 前缀归进来, 这里只给一行固定的入口
const dmView = (core: Core): ProjectView => ({
  id: DM_PROJECT_ID, workspace: "", name: DM_PROJECT_NAME, access: "invite", status: "active", createdBy: core.users.ownerId(), created: 0, ord: 0, builtin: "dm", role: "member", manage: false, domains: [], chats: [],
});

/** 看得到的星标: 项目与域跟着项目走, 群要么在看得到的项目里, 要么我本来就在群里。 */
function visibleStars(x: Ctx, stars: StarRef[], projects: ProjectView[]): StarRef[] {
  const ps = new Set(projects.map((p) => p.id));
  const ds = new Set(projects.flatMap((p) => p.domains.map((d) => d.id)));
  const cs = new Set(projects.flatMap((p) => p.chats.map((c) => c.channel)));
  const chatOk = (ch: string) => cs.has(ch) || (x.sys ? ownerSeesRoom(x.core, ch) : !!x.core.rooms.member(ch, x.uid));
  return stars.filter((s) => (s.k === "project" ? ps.has(s.id) : s.k === "domain" ? ds.has(s.id) : chatOk(s.id)));
}

export async function projectsView(core: Core, uid: string): Promise<ProjectsView> {
  const x = ctxOf(core, uid);
  const projects = [dmView(core), ...projectViews(x, core.projects.projects())];
  return { workspaces: core.projects.workspaces().map((w) => workspaceView(x, w)), projects, stars: visibleStars(x, await core.projectFeed.stars(uid), projects) };
}

export function workspaceViews(core: Core, uid: string): WorkspaceView[] {
  const x = ctxOf(core, uid);
  return core.projects.workspaces().map((w) => workspaceView(x, w));
}

/** 增量: 这些工作区与项目在我眼里现在的样子; 不存在的与看不到的不出现。 */
export function partialView(core: Core, uid: string, workspaces: Iterable<string>, projects: Iterable<string>): { workspaces: WorkspaceView[]; projects: ProjectView[] } {
  const x = ctxOf(core, uid);
  const ws = [...workspaces].flatMap((id) => core.projects.workspace(id) ?? []);
  const ps = [...projects].flatMap((id) => core.projects.project(id) ?? []);
  return { workspaces: ws.map((w) => workspaceView(x, w)), projects: projectViews(x, ps) };
}

export async function starsView(core: Core, uid: string): Promise<StarRef[]> {
  const x = ctxOf(core, uid);
  return visibleStars(x, await core.projectFeed.stars(uid), projectViews(x, core.projects.projects()));
}
