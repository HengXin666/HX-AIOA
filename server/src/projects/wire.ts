import { DM_PROJECT_ID, NOVICE_WORKSPACE_ID } from "@hx-aioa/protocol";
import type { Accounts } from "../accounts/service";
import { joinRoom } from "../api-rooms";
import type { Core } from "../core";
import type { Pipeline } from "../pipeline";
import { ROLE_ADMIN, ROLE_MEMBER } from "./constants";
import { ProjectFeed, type StarKv } from "./feed";
import { migrateProjects } from "./migrate";
import { ownerNotified } from "./push";
import { ProjectStore } from "./store";

export function projectParts(sql: SqlStorage, kv: StarKv, core: () => Core, owner: () => string, pipeline: Pipeline): Pick<Core, "projects" | "projectFeed"> {
  pipeline.notifies = (ev) => ownerNotified(core(), ev);
  return { projects: new ProjectStore(sql, owner), projectFeed: new ProjectFeed(core, kv) };
}

/** 账号邀请可选的工作区: 系统管理员全部, 其余只有自己管理的; 新手村总在, 不列。 */
export function inviteWorkspaces(core: Core, uid: string | null, sys: boolean): string[] {
  const all = core.projects.workspaces().map((w) => w.id).filter((id) => id !== NOVICE_WORKSPACE_ID);
  if (sys) return all;
  const roles = uid ? core.projects.workspaceRoles(uid) : new Map();
  return all.filter((id) => roles.get(id) === ROLE_ADMIN);
}

export function joinWorkspaces(core: Core, uid: string, workspaces: readonly string[]): void {
  const ws = workspaces.filter((w) => core.projects.workspace(w));
  if (ws.length) core.projectFeed.change({ workspaces: ws, users: [uid] }, () => ws.forEach((w) => core.projects.joinWorkspace(w, uid, ROLE_MEMBER)));
}

// 用群邀请码注册的新账号归入该群所在项目的工作区
function joinChatWorkspace(core: Core, uid: string, grp: string): void {
  const pid = core.projects.projectOf(grp);
  const p = pid && pid !== DM_PROJECT_ID ? core.projects.project(pid) : null;
  if (p && p.workspace !== NOVICE_WORKSPACE_ID) joinWorkspaces(core, uid, [p.workspace]);
}

export function wireProjects(a: Accounts, core: Core, sql: SqlStorage, tx: <T>(fn: () => T) => T): void {
  a.joinRoom = async (uid, code) => {
    const grp = await joinRoom(core, uid, code);
    joinChatWorkspace(core, uid, grp);
    return grp;
  };
  a.onSetup = () => migrateProjects(core, sql, tx, () => a.dir.users());
  a.inviteWorkspaces = (uid, sys) => inviteWorkspaces(core, uid, sys);
  a.onJoinWorkspaces = (uid, ws) => joinWorkspaces(core, uid, ws);
}
