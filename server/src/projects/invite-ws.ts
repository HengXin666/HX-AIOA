import { NOVICE_WORKSPACE_ID } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { ROLE_ADMIN } from "./constants";

/** 邀请可选的工作区: 系统管理员全部, 其余只有自己管理的; 新手村总在, 不列。 */
export function inviteWorkspaces(core: Core, uid: string | null, sys: boolean): string[] {
  const all = core.projects.workspaces().map((w) => w.id).filter((id) => id !== NOVICE_WORKSPACE_ID);
  if (sys) return all;
  const roles = uid ? core.projects.workspaceRoles(uid) : new Map();
  return all.filter((id) => roles.get(id) === ROLE_ADMIN);
}

/** 群邀请码带的工作区 (#259): 只给未归类的群, 与账号邀请同一条权限; 不合法返回错误。 */
export function roomInviteWorkspaces(core: Core, uid: string, grp: string, raw: unknown): string[] | string {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) return "workspaces 必须是数组";
  const picked = [...new Set(raw.map(String))].filter((x) => x !== NOVICE_WORKSPACE_ID);
  if (!picked.length) return [];
  if (core.projects.placeOf(grp)) return "群已在项目里, 新账号跟项目的工作区走";
  const allowed = inviteWorkspaces(core, uid, core.projects.isSys(uid));
  return picked.every((x) => allowed.includes(x)) ? picked : "工作区不存在或无权选择";
}
