import { canManageProject, checkPlace, parseProjectStars, selfOwnerOf, type ChatPlace } from "@hx-aioa/protocol";
import { CODE_NOT_FOUND, DELETE, GET, PATCH, POST, PUT } from "../constants";
import { ROOM, type ReqCtx, type Route, route } from "../core";
import { ApiFail, json, readJson } from "../http";
import { refreshChatRepo } from "../repo/points";
import { mustSee, rank, roleIn } from "../room-access";
import { bad, body, forbidden, iconArg, idParam, mustManageProject, mustOpenProject, nameArg, newId, ordArg, pending, uidOf } from "./access";
import { DOMAIN_ID_PREFIX, ERR_NO_DOMAIN, MY_PROJECT_ID, PATH_CHAT_PLACE, PATH_PROJECT_DOMAIN, PATH_PROJECT_DOMAINS, PATH_PROJECT_STARS, STATUS_ACTIVE } from "./constants";
import { chatsMoved, membersOf } from "./sync";
import { partialView, starsView } from "./view";

const project = (c: ReqCtx, id: string) => partialView(c.core, uidOf(c), [], [id]).projects[0] ?? null;

async function addDomain(c: ReqCtx): Promise<Response> {
  const p = mustOpenProject(c.core.projects, uidOf(c), idParam(c));
  const name = nameArg((await body(c)).name, true)!;
  const d = c.core.projectFeed.change({ projects: [p.id] }, () => c.core.projects.createDomain({ id: newId(DOMAIN_ID_PREFIX), project: p.id, name }));
  return json({ domain: d, project: project(c, p.id) });
}

function mustDomain(c: ReqCtx): { project: string; domain: string } {
  const p = mustManageProject(c.core.projects, uidOf(c), idParam(c));
  const d = c.core.projects.domain(idParam(c, 1));
  if (!d || d.project !== p.id) throw new ApiFail(404, CODE_NOT_FOUND, ERR_NO_DOMAIN);
  return { project: p.id, domain: d.id };
}

async function patchDomain(c: ReqCtx): Promise<Response> {
  const { project: pid, domain } = mustDomain(c);
  const b = await body(c);
  const next = { name: nameArg(b.name, false), ord: ordArg(b.ord), icon: iconArg(b.icon) };
  c.core.projectFeed.change({ projects: [pid] }, () => c.core.projects.patchDomain(domain, next));
  return json({ project: project(c, pid) });
}

// 删域: 它的群平铺到项目下
function dropDomain(c: ReqCtx): Response {
  const { project: pid, domain } = mustDomain(c);
  c.core.projectFeed.change({ projects: [pid] }, () => c.core.projects.deleteDomain(domain));
  return json({ project: project(c, pid) });
}

const manages = (c: ReqCtx, uid: string, id: string) => {
  const p = c.core.projects.project(id);
  return !!p && canManageProject(c.core.projects.viewer(uid, p));
};

// 放群: 要管得了目标项目; 从别的项目挪过来还要管得了原项目; 没位置的群要群主或群管理员才能放; project 为 null 即移回我的项目 (群总要有项目)
async function putPlace(c: ReqCtx): Promise<Response> {
  const uid = uidOf(c);
  const store = c.core.projects;
  const channel = idParam(c);
  const meta = c.core.chats.chat(channel);
  if (!meta || meta.deleted) throw new ApiFail(404, CODE_NOT_FOUND, "群不存在");
  mustSee(c.core, c.who, channel);
  const raw = ((await readJson(c.req)) ?? {}) as Record<string, unknown>;
  const cur = store.placeOf(channel);
  if (cur && !manages(c, uid, cur.project)) throw forbidden();
  if (!cur && !store.isSys(uid) && rank(roleIn(c.core, c.who, channel) ?? "member") < rank("admin")) throw forbidden();
  let next: ChatPlace | null = null;
  const back = raw.project === null;
  if (!back || store.project(MY_PROJECT_ID)) {
    const pid = back ? MY_PROJECT_ID : typeof raw.project === "string" ? raw.project : "";
    if (!back && !manages(c, uid, pid)) throw forbidden();
    if (store.project(pid)?.status !== STATUS_ACTIVE) throw pending();
    const domain = !back && typeof raw.domain === "string" && raw.domain ? raw.domain : undefined;
    next = { channel, project: pid, ...(domain ? { domain } : {}), ord: ordArg(raw.ord) ?? (cur?.project === pid ? cur.ord : store.nextPlaceOrd(pid)) };
    const err = selfOwnerOf(channel) ? "个人通知群不能放进项目" : checkPlace(next, (id) => store.domain(id) ?? undefined);
    if (err) throw bad(err);
  } else if (!cur) return json({ place: null });
  const before = membersOf(c.core, [channel]);
  c.core.projectFeed.change({ projects: [cur?.project, next?.project] }, () => (next ? store.setPlace(next) : store.unplace(channel)));
  chatsMoved(c.core, before);
  await refreshChatRepo(c.core, channel);
  return json({ place: next });
}

/** POST /chats 带 project (和 domain): 要管得了这个项目; 不带返回 null, 仍只有主人能建。 */
export function newChatPlace(c: ReqCtx, raw: unknown): Omit<ChatPlace, "channel" | "ord"> | null {
  const b = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  if (b.project === undefined || b.project === null) return null;
  const pid = typeof b.project === "string" ? b.project : "";
  mustOpenProject(c.core.projects, uidOf(c), pid);
  const domain = typeof b.domain === "string" && b.domain ? b.domain : undefined;
  const err = checkPlace({ channel: "", project: pid, ...(domain ? { domain } : {}) }, (id) => c.core.projects.domain(id) ?? undefined);
  if (err) throw bad(err);
  return { project: pid, ...(domain ? { domain } : {}) };
}

export function placeNewChat(c: ReqCtx, channel: string, at: Omit<ChatPlace, "channel" | "ord">): void {
  const store = c.core.projects;
  c.core.projectFeed.change({ projects: [at.project] }, () => store.setPlace({ ...at, channel, ord: store.nextPlaceOrd(at.project) }));
}

async function getStars(c: ReqCtx): Promise<Response> {
  return json({ stars: await starsView(c.core, uidOf(c)) });
}

async function putStars(c: ReqCtx): Promise<Response> {
  const uid = uidOf(c);
  const raw = await readJson(c.req);
  const stars = parseProjectStars(Array.isArray(raw) ? raw : (raw as { stars?: unknown } | undefined)?.stars);
  if (typeof stars === "string") throw bad(stars);
  await c.core.projectFeed.setStars(uid, stars);
  return json({ stars: await starsView(c.core, uid) });
}

export const PLACE_ROUTES: Route[] = [
  route(POST, PATH_PROJECT_DOMAINS, ROOM, addDomain),
  route(PATCH, PATH_PROJECT_DOMAIN, ROOM, patchDomain),
  route(DELETE, PATH_PROJECT_DOMAIN, ROOM, dropDomain),
  route(PUT, PATH_CHAT_PLACE, ROOM, putPlace),
  route(GET, PATH_PROJECT_STARS, ROOM, getStars),
  route(PUT, PATH_PROJECT_STARS, ROOM, putStars),
];
