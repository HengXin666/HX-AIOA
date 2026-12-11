import { PROJECT_ACCESS, ROOM_INVITE_MAX_TTL_HOURS, ROOM_INVITE_MAX_USES, ROOM_INVITE_TTL_HOURS, canCreateProject, type Project, type ProjectAccess } from "@hx-aioa/protocol";
import { CODE_CONFLICT, CODE_EXPIRED, CODE_NOT_FOUND, DELETE, GET, PATCH, POST } from "../constants";
import { ROOM, type ReqCtx, type Route, route } from "../core";
import { ApiFail, clampInt, json, readJson } from "../http";
import { bad, body, forbidden, iconArg, idParam, isIn, managesWorkspace, mustManageProject, mustOpenProject, mustSeeProject, mustWorkspace, nameArg, newId, ordArg, pending, uidOf } from "./access";
import { PATH_PROJECT, PATH_PROJECT_APPROVE, PATH_PROJECT_INVITES, PATH_PROJECT_JOIN, PATH_PROJECTS, MY_PROJECT_ID, PROJECT_ID_PREFIX, ROLE_ADMIN, ROLE_MEMBER, STATUS_ACTIVE } from "./constants";
import { approvalRequested, approvalSettled } from "./approval-notice";
import { homeChats } from "./home";
import { chatsMoved, memberMoved, membersOf } from "./sync";
import { partialView, projectsView } from "./view";

const HOUR_MS = 3600_000;
const ERR_BAD_INVITE = "项目邀请无效";

function accessArg(v: unknown): ProjectAccess | undefined {
  if (v === undefined) return undefined;
  if (!isIn(PROJECT_ACCESS, v)) throw bad(`access 只能是 ${PROJECT_ACCESS.join(" / ")}`);
  return v;
}

const viewOf = (c: ReqCtx, uid: string, id: string) => partialView(c.core, uid, [], [id]).projects[0] ?? null;

async function list(c: ReqCtx): Promise<Response> {
  return json(await projectsView(c.core, uidOf(c)));
}

// 按工作区 createProject 判定: 直接建成, 建成待审批, 或 403; 建的人是项目管理员
async function create(c: ReqCtx): Promise<Response> {
  const uid = uidOf(c);
  const store = c.core.projects;
  const b = await body(c);
  const w = mustWorkspace(store, typeof b.workspace === "string" ? b.workspace : "");
  const name = nameArg(b.name, true)!;
  const status = canCreateProject(w, store.workspaceRole(w.id, uid), store.isSys(uid));
  if (!status) throw forbidden();
  const p: Project = { id: newId(PROJECT_ID_PREFIX), workspace: w.id, name, access: accessArg(b.access) ?? "workspace", status, createdBy: uid, created: Date.now(), ord: store.nextOrd("project", "workspace = ?", w.id) + 1 };
  c.core.projectFeed.change({ projects: [p.id] }, () => {
    store.ensureProject(p);
    store.joinProject(p.id, uid, ROLE_ADMIN);
  });
  if (status !== STATUS_ACTIVE) await approvalRequested(c.core, p);
  return json({ project: viewOf(c, uid, p.id) });
}

async function patch(c: ReqCtx): Promise<Response> {
  const uid = uidOf(c);
  const store = c.core.projects;
  const p = mustManageProject(store, uid, idParam(c));
  const b = await body(c);
  const next = { name: nameArg(b.name, false), access: accessArg(b.access), ord: ordArg(b.ord), icon: iconArg(b.icon) };
  c.core.projectFeed.change({ projects: [p.id] }, () => store.patchProject(p.id, next));
  return json({ project: viewOf(c, uid, p.id) });
}

/** 删项目或驳回申请: 群回到我的项目, 只经项目进群的人失去这些群; 我的项目收着没归属的群, 不能删。 */
async function dropProject(c: ReqCtx, p: Project): Promise<Response> {
  if (p.id === MY_PROJECT_ID) throw bad("我的项目收着没归属的群, 不能删");
  const store = c.core.projects;
  const before = membersOf(c.core, store.places([p.id]).map((x) => x.channel));
  const chats = c.core.projectFeed.change({ projects: [p.id] }, () => store.deleteProject(p.id));
  homeChats(c.core, chats);
  chatsMoved(c.core, before);
  if (p.status !== STATUS_ACTIVE) await approvalSettled(c.core, p, uidOf(c) === p.createdBy ? "withdrawn" : "rejected");
  return json({ ok: true });
}

const drop = (c: ReqCtx) => dropProject(c, mustManageProject(c.core.projects, uidOf(c), idParam(c)));

function mustPending(c: ReqCtx): Project {
  const uid = uidOf(c);
  const p = mustSeeProject(c.core.projects, uid, idParam(c));
  if (!managesWorkspace(c.core.projects, uid, p.workspace)) throw forbidden();
  if (p.status !== "pending") throw new ApiFail(409, CODE_CONFLICT, "项目不在待审批");
  return p;
}

async function approve(c: ReqCtx): Promise<Response> {
  const p = mustPending(c);
  c.core.projectFeed.change({ projects: [p.id] }, () => c.core.projects.patchProject(p.id, { status: STATUS_ACTIVE }));
  await approvalSettled(c.core, p, "approved");
  return json({ project: viewOf(c, uidOf(c), p.id) });
}

const reject = (c: ReqCtx) => dropProject(c, mustPending(c));

async function inviteTarget(c: ReqCtx, uid: string, id: string, code: string): Promise<Project> {
  const store = c.core.projects;
  if (!code) return mustSeeProject(store, uid, id);
  const r = await store.checkInvite(code);
  if (r === "expired") throw new ApiFail(410, CODE_EXPIRED, "项目邀请已过期或已用完");
  const p = r !== "missing" && r.project === id ? store.project(id) : null;
  if (!p) throw new ApiFail(404, CODE_NOT_FOUND, ERR_BAD_INVITE);
  return p;
}

// 看得到的项目点 "加入"; 邀请制项目要带项目邀请码
async function join(c: ReqCtx): Promise<Response> {
  const uid = uidOf(c);
  const store = c.core.projects;
  const raw = ((await readJson(c.req)) ?? {}) as Record<string, unknown>;
  const code = typeof raw.code === "string" ? raw.code.trim() : "";
  const p = await inviteTarget(c, uid, idParam(c), code);
  if (p.status !== STATUS_ACTIVE) throw pending();
  if (!store.projectRole(p.id, uid)) {
    c.core.projectFeed.change({ projects: [p.id], users: [uid] }, () => store.joinProject(p.id, uid, ROLE_MEMBER));
    if (code) await store.useInvite(code);
    memberMoved(c.core, p.id, uid);
  }
  return json({ project: viewOf(c, uid, p.id) });
}

async function createInvite(c: ReqCtx): Promise<Response> {
  const p = mustOpenProject(c.core.projects, uidOf(c), idParam(c));
  const raw = ((await readJson(c.req)) ?? {}) as Record<string, unknown>;
  const hours = clampInt(String(raw.ttlHours ?? ""), ROOM_INVITE_TTL_HOURS, ROOM_INVITE_MAX_TTL_HOURS);
  const maxUses = clampInt(String(raw.maxUses ?? ""), ROOM_INVITE_MAX_USES, ROOM_INVITE_MAX_USES);
  const { code, expires } = await c.core.projects.createInvite(p.id, hours * HOUR_MS, maxUses);
  return json({ code, project: p.id, expires, maxUses });
}

export const PROJECT_ROUTES: Route[] = [
  route(GET, PATH_PROJECTS, ROOM, list),
  route(POST, PATH_PROJECTS, ROOM, create),
  route(PATCH, PATH_PROJECT, ROOM, patch),
  route(DELETE, PATH_PROJECT, ROOM, drop),
  route(POST, PATH_PROJECT_APPROVE, ROOM, approve),
  route(DELETE, PATH_PROJECT_APPROVE, ROOM, reject),
  route(POST, PATH_PROJECT_JOIN, ROOM, join),
  route(POST, PATH_PROJECT_INVITES, ROOM, createInvite),
];
