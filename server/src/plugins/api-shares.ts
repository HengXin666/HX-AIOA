import { PATH_SHARE, PATH_SHARE_ACCEPT, PATH_SHARE_DECLINE, PATH_SHARE_LOG, PATH_SHARE_SHEET, PATH_SHARES, type ShareInvite, type ShareLists, type ShareRolePatch, type ShareSheet } from "@hx-aioa/protocol";
import { CODE_FORBIDDEN, DELETE, ERR_FORBIDDEN, GET, PATCH, POST } from "../constants";
import { ROOM, type ReqCtx, type Route, route } from "../core";
import { ApiFail, json, pathParam, readJson } from "../http";
import { accept, declOf, decline, drop, invite, setRole, sweepShares, viewOf } from "./share-svc";
import type { ShareKey } from "./share-store";
import { isAdmin, personOf } from "./who";

// 资源列表最多给这么多 (共享面板一屏选)
const MAX_SHEET_RESOURCES = 200;
const LOG_LIMIT = 200;

const param = (c: ReqCtx, i: number) => pathParam(c.params, i);

/** 共享只给真人账号 (主人与子号自己); 任何 key 都不能发邀请或接受。 */
function person(c: ReqCtx): string {
  const uid = personOf(c.core, c.who);
  if (!uid) throw new ApiFail(403, CODE_FORBIDDEN, ERR_FORBIDDEN);
  return uid;
}

const keyOf = (c: ReqCtx): ShareKey => ({ plugin: param(c, 0), type: param(c, 1), owner: param(c, 2), rid: param(c, 3), member: param(c, 4) });

// 我共享出去的与共享给我的; 顺手清掉过期的邀请
function lists(c: ReqCtx): Response {
  const uid = person(c);
  sweepShares(c.core);
  const all = c.core.shares.list();
  const body: ShareLists = { out: all.filter((s) => s.owner === uid).map((s) => viewOf(c.core, s)), in: all.filter((s) => s.member === uid).map((s) => viewOf(c.core, s)) };
  return json(body);
}

async function create(c: ReqCtx): Promise<Response> {
  const body = (await readJson(c.req)) as Partial<ShareInvite> | undefined;
  return json({ share: await invite(c.core, person(c), body) });
}

// 内核共享面板: 我拥有的这类资源, 每个资源现有成员, 可邀请的账号 (本部署的正常账号, 不含自己)
function sheet(c: ReqCtx): Response {
  const uid = person(c);
  const plugin = param(c, 0);
  const type = param(c, 1);
  const d = declOf(c.core, plugin, type);
  const resources = c.core.l2a.shareList(plugin, uid, type).slice(0, MAX_SHEET_RESOURCES);
  const members = c.core.shares.list().filter((s) => s.plugin === plugin && s.type === type && s.owner === uid).map((s) => viewOf(c.core, s));
  const people = (c.core.users.list?.() ?? []).filter((u) => u.status === "active" && u.id !== uid).map((u) => ({ id: u.id, name: u.name, display: u.display || u.name, ...(u.avatar ? { avatar: u.avatar } : {}) }));
  const body: ShareSheet = { plugin, type, label: d.label, roles: d.roles, resources, members, people };
  return json(body);
}

async function patch(c: ReqCtx): Promise<Response> {
  const body = (await readJson(c.req)) as Partial<ShareRolePatch> | undefined;
  return json({ share: setRole(c.core, person(c), keyOf(c), body?.role) });
}

const remove = (c: ReqCtx): Response => json({ action: drop(c.core, person(c), keyOf(c)) });
const doAccept = (c: ReqCtx): Response => json(accept(c.core, person(c), keyOf(c)));
const doDecline = (c: ReqCtx): Response => {
  decline(c.core, person(c), keyOf(c));
  return json({ ok: true });
};

// 审计: 只给管理员
function log(c: ReqCtx): Response {
  if (!isAdmin(c.who)) throw new ApiFail(403, CODE_FORBIDDEN, ERR_FORBIDDEN);
  return json({ log: c.core.shares.recent(LOG_LIMIT) });
}

export const SHARE_ROUTES: Route[] = [
  route(GET, PATH_SHARES, ROOM, lists),
  route(POST, PATH_SHARES, ROOM, create),
  route(GET, PATH_SHARE_SHEET, ROOM, sheet),
  route(GET, PATH_SHARE_LOG, ROOM, log),
  route(POST, PATH_SHARE_ACCEPT, ROOM, doAccept),
  route(POST, PATH_SHARE_DECLINE, ROOM, doDecline),
  route(PATCH, PATH_SHARE, ROOM, patch),
  route(DELETE, PATH_SHARE, ROOM, remove),
];
