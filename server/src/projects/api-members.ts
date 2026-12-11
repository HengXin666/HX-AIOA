import { CODE_CONFLICT, CODE_NOT_FOUND, DELETE, GET, PATCH, POST } from "../constants";
import { ROOM, type ReqCtx, type Route, route } from "../core";
import { ApiFail, json } from "../http";
import { body, forbidden, idParam, mustManageProject, mustOpenProject, mustSeeProject, roleArg, uidOf } from "./access";
import { ERR_LAST_ADMIN, ERR_NO_ACCOUNT, ERR_NO_MEMBER, PATH_PROJECT_MEMBER, PATH_PROJECT_MEMBERS, ROLE_ADMIN } from "./constants";
import type { ProjectStore } from "./store";
import { memberMoved } from "./sync";

const members = (c: ReqCtx, project: string) => json({ members: c.core.projects.projectMembers(project) });

// 降级或移出前: 不能让项目没有管理员
function keepAdmin(store: ProjectStore, project: string, target: string): void {
  const admins = store.projectMembers(project).filter((m) => m.role === ROLE_ADMIN);
  if (admins.length === 1 && admins[0]!.member === target) throw new ApiFail(409, CODE_CONFLICT, ERR_LAST_ADMIN);
}

function list(c: ReqCtx): Response {
  return members(c, mustSeeProject(c.core.projects, uidOf(c), idParam(c)).id);
}

// 项目管理员拉人或任命管理员; 被拉的人立即拿到项目下全部群
async function add(c: ReqCtx): Promise<Response> {
  const store = c.core.projects;
  const p = mustOpenProject(store, uidOf(c), idParam(c));
  const b = await body(c);
  const u = typeof b.user === "string" ? c.core.users.find(b.user) : null;
  if (!u || u.status !== "active") throw new ApiFail(404, CODE_NOT_FOUND, ERR_NO_ACCOUNT);
  const cur = store.projectRole(p.id, u.id);
  const role = b.role === undefined && cur ? cur : roleArg(b.role);
  if (role !== ROLE_ADMIN) keepAdmin(store, p.id, u.id);
  c.core.projectFeed.change({ projects: [p.id], users: [u.id] }, () => store.setProjectMember(p.id, u.id, role));
  if (!cur) memberMoved(c.core, p.id, u.id);
  return members(c, p.id);
}

async function patch(c: ReqCtx): Promise<Response> {
  const uid = uidOf(c);
  const store = c.core.projects;
  const p = mustManageProject(store, uid, idParam(c));
  const target = idParam(c, 1);
  if (!store.projectRole(p.id, target)) throw new ApiFail(404, CODE_NOT_FOUND, ERR_NO_MEMBER);
  if (target !== uid && store.isSys(target) && !store.isSys(uid)) throw forbidden();
  const role = roleArg((await body(c)).role);
  if (role !== ROLE_ADMIN) keepAdmin(store, p.id, target);
  c.core.projectFeed.change({ projects: [p.id], users: [target] }, () => store.setProjectMember(p.id, target, role));
  return members(c, p.id);
}

// 管理者踢人, 或自己退出; 退出即失去项目下全部群
function remove(c: ReqCtx): Response {
  const uid = uidOf(c);
  const store = c.core.projects;
  const target = idParam(c, 1);
  const p = target === uid ? mustSeeProject(store, uid, idParam(c)) : mustManageProject(store, uid, idParam(c));
  if (!store.projectRole(p.id, target)) throw new ApiFail(404, CODE_NOT_FOUND, ERR_NO_MEMBER);
  if (target !== uid && store.isSys(target) && !store.isSys(uid)) throw forbidden();
  keepAdmin(store, p.id, target);
  c.core.projectFeed.change({ projects: [p.id], users: [target] }, () => store.leaveProject(p.id, target));
  memberMoved(c.core, p.id, target);
  return members(c, p.id);
}

export const PROJECT_MEMBER_ROUTES: Route[] = [
  route(GET, PATH_PROJECT_MEMBERS, ROOM, list),
  route(POST, PATH_PROJECT_MEMBERS, ROOM, add),
  route(PATCH, PATH_PROJECT_MEMBER, ROOM, patch),
  route(DELETE, PATH_PROJECT_MEMBER, ROOM, remove),
];
