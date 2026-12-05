import { CREATE_PROJECT_MODES, NOVICE_WORKSPACE_ID, isIconRef, type CreateProjectMode } from "@hx-aioa/protocol";
import { CODE_CONFLICT, CODE_NOT_FOUND, DELETE, GET, PATCH, POST, PUT } from "../constants";
import { ROOM, type ReqCtx, type Route, route } from "../core";
import { ApiFail, json } from "../http";
import { bad, body, forbidden, locked, idParam, isIn, managesWorkspace, mustWorkspace, nameArg, newId, ordArg, roleArg, uidOf } from "./access";
import { ERR_NO_ACCOUNT, ERR_NO_MEMBER, PATH_WORKSPACE, PATH_WORKSPACE_MEMBER, PATH_WORKSPACE_MEMBERS, PATH_WORKSPACES, ROLE_ADMIN, WORKSPACE_ID_PREFIX } from "./constants";
import { workspaceViews } from "./view";

// 普通工作区可选的三档; none 只给新手村
const MODES = CREATE_PROJECT_MODES.filter((m) => m !== "none");

function modeArg(v: unknown): CreateProjectMode | undefined {
  if (v === undefined) return undefined;
  if (!isIn(MODES, v)) throw bad(`createProject 只能是 ${MODES.join(" / ")}`);
  return v;
}

// null 清掉回到默认头像
function iconArg(v: unknown): string | null | undefined {
  if (v === undefined || v === null) return v;
  if (!isIconRef(v)) throw bad("icon 必须是图标名, 或 img: / svg: 加上传得到的 id");
  return v;
}

const list = (c: ReqCtx) => json({ workspaces: workspaceViews(c.core, uidOf(c)) });

function mustSys(c: ReqCtx): string {
  const uid = uidOf(c);
  if (!c.core.projects.isSys(uid)) throw forbidden();
  return uid;
}

async function create(c: ReqCtx): Promise<Response> {
  const uid = mustSys(c);
  const b = await body(c);
  const name = nameArg(b.name, true)!;
  const store = c.core.projects;
  const w = { id: newId(WORKSPACE_ID_PREFIX), name, createProject: modeArg(b.createProject) ?? "anyone", builtin: false, ord: store.nextOrd("workspace") + 1 };
  c.core.projectFeed.change({ workspaces: [w.id] }, () => {
    store.ensureWorkspace(w);
    store.setWorkspaceMember(w.id, uid, ROLE_ADMIN);
  });
  return json({ workspace: w });
}

// 名字与排序只有系统管理员改; createProject 与 icon 工作区管理员也能改, 新手村的 createProject 谁都不能改
async function patch(c: ReqCtx): Promise<Response> {
  const uid = uidOf(c);
  const store = c.core.projects;
  const w = mustWorkspace(store, idParam(c));
  const b = await body(c);
  const p = { name: nameArg(b.name, false), ord: ordArg(b.ord), createProject: modeArg(b.createProject), icon: iconArg(b.icon) };
  if ((p.name !== undefined || p.ord !== undefined) && !store.isSys(uid)) throw forbidden();
  if ((p.createProject !== undefined || p.icon !== undefined) && !managesWorkspace(store, uid, w.id)) throw forbidden();
  if (p.createProject !== undefined && w.id === NOVICE_WORKSPACE_ID) throw locked();
  c.core.projectFeed.change({ workspaces: [w.id] }, () => store.patchWorkspace(w.id, p));
  return json({ workspace: store.workspace(w.id) });
}

function drop(c: ReqCtx): Response {
  mustSys(c);
  const store = c.core.projects;
  const w = mustWorkspace(store, idParam(c));
  if (w.builtin) throw locked();
  if (store.projects(w.id).length) throw new ApiFail(409, CODE_CONFLICT, "工作区里还有项目, 先删掉或移走");
  c.core.projectFeed.change({ workspaces: [w.id] }, () => store.deleteWorkspace(w.id));
  return json({ ok: true });
}

// 所有人看得到所有工作区, 成员名单用于按工作区给人分组
function members(c: ReqCtx): Response {
  uidOf(c);
  const w = mustWorkspace(c.core.projects, idParam(c));
  return json({ members: c.core.projects.workspaceMembers(w.id) });
}

// 加人或改身份: 工作区管理员只能加普通成员, 任命管理员只有系统管理员
async function put(c: ReqCtx): Promise<Response> {
  const uid = uidOf(c);
  const store = c.core.projects;
  const w = mustWorkspace(store, idParam(c));
  if (!managesWorkspace(store, uid, w.id)) throw forbidden();
  const b = await body(c);
  const u = typeof b.user === "string" ? c.core.users.find(b.user) : null;
  if (!u || u.status !== "active") throw new ApiFail(404, CODE_NOT_FOUND, ERR_NO_ACCOUNT);
  const role = roleArg(b.role);
  const cur = store.workspaceRole(w.id, u.id);
  if ((role === ROLE_ADMIN || cur === ROLE_ADMIN) && !store.isSys(uid)) throw forbidden();
  c.core.projectFeed.change({ workspaces: [w.id], projects: store.projects(w.id).map((p) => p.id), users: [u.id] }, () => store.setWorkspaceMember(w.id, u.id, role));
  return json({ members: store.workspaceMembers(w.id) });
}

// 新手村不能退出; 移出管理员只有系统管理员
function remove(c: ReqCtx): Response {
  const uid = uidOf(c);
  const store = c.core.projects;
  const w = mustWorkspace(store, idParam(c));
  const target = idParam(c, 1);
  if (w.id === NOVICE_WORKSPACE_ID) throw locked();
  if (!managesWorkspace(store, uid, w.id)) throw forbidden();
  const cur = store.workspaceRole(w.id, target);
  if (!cur) throw new ApiFail(404, CODE_NOT_FOUND, ERR_NO_MEMBER);
  if (cur === ROLE_ADMIN && !store.isSys(uid)) throw forbidden();
  c.core.projectFeed.change({ workspaces: [w.id], projects: store.projects(w.id).map((p) => p.id), users: [target] }, () => store.leaveWorkspace(w.id, target));
  return json({ members: store.workspaceMembers(w.id) });
}

export const WORKSPACE_ROUTES: Route[] = [
  route(GET, PATH_WORKSPACES, ROOM, list),
  route(POST, PATH_WORKSPACES, ROOM, create),
  route(PATCH, PATH_WORKSPACE, ROOM, patch),
  route(DELETE, PATH_WORKSPACE, ROOM, drop),
  route(GET, PATH_WORKSPACE_MEMBERS, ROOM, members),
  route(PUT, PATH_WORKSPACE_MEMBERS, ROOM, put),
  route(DELETE, PATH_WORKSPACE_MEMBER, ROOM, remove),
];
