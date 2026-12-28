import {
  CONTEXT_REASON_MAX,
  CONTEXT_TEXT_MAX,
  ctxSourceId,
  isContextLevel,
  isContextMode,
  PATH_CHAT_CONTEXT,
  PATH_CHAT_CONTEXT_ACK,
  PATH_CHAT_CONTEXT_DIFF,
  PATH_CTX_CONTEXT,
  PATH_CTX_CONTEXT_ACK,
  PATH_CHAT_CONTEXT_SKILL,
  PATH_CTX_CONTEXT_SKILL,
  contextSkill,
  type ContextSkillBundle,
  type ContextAckReply,
  type ContextSaveReply,
  type ContextUser,
  type CtxContextReply,
  type RoomRole,
} from "@hx-aioa/protocol";
import { canRead } from "../api-chats";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN, CODE_NOT_FOUND, ERR_NO_RESOURCE, GET, POST, PUT } from "../constants";
import { type Core, ROOM, type ReqCtx, type Route, route } from "../core";
import { ctxSource } from "../ctx/mention";
import { guardedReader, roomDenied } from "../ctx/read";
import type { CtxReq } from "../ctx/route";
import { ApiFail, json, readJson } from "../http";
import { reactorOf } from "../reactions";
import { roleIn } from "../room-access";
import { ERR_CONTEXT_NEED_SEND } from "./points";
import { ackLoad, composeOf, diffOf, revOf, saveLayer, shaOf, slotsOf, viewOf, type ContextActor } from "./service";

// 共享上下文 (#2127) 的接口: 账号版 (群文件处的子页) 按群路径, 外接令牌版按 ?room=; 判权只经切点 context.write.allow
const Q_ROOM = "room";
const Q_HAVE = "have";
const Q_LEVEL = "level";
const Q_REV = "rev";
const SEND = "send";
const ERR_REASON = "改共享上下文要写理由";
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const bad = (text: string) => new ApiFail(400, CODE_BAD_REQUEST, text);

export function roomOf(c: ReqCtx): string {
  const grp = decodeURIComponent(c.params[0] ?? "");
  if (!grp || !canRead(c.core, c.who, grp)) throw new ApiFail(404, CODE_NOT_FOUND, ERR_NO_RESOURCE);
  return grp;
}

/** 账号或接入 key 的身份: 主人与子号按账号, key 记成 key:<id> (与群资料里定时巡群的 keyId 对得上)。 */
export function userActor(c: ReqCtx, grp: string): ContextActor {
  const who = c.who;
  const role = roleIn(c.core, who, grp);
  if (who.owner || who.member) {
    return { actor: reactorOf(c.core, who, grp) ?? { id: "", name: "" }, role, owner: who.owner, via: "user" };
  }
  return { actor: { id: `key:${who.key.id}`, name: who.key.name }, role: null, owner: false, via: "user" };
}

function parseSave(raw: unknown) {
  if (!isObj(raw) || !isContextLevel(raw.level)) throw bad("level 只能是 project / domain / room");
  if (typeof raw.text !== "string" || raw.text.length > CONTEXT_TEXT_MAX) throw bad(`text 必须是字符串, 最多 ${CONTEXT_TEXT_MAX} 字`);
  const reason = typeof raw.reason === "string" ? raw.reason.trim() : "";
  if (!reason) throw bad(ERR_REASON);
  return { level: raw.level, text: raw.text, reason: reason.slice(0, CONTEXT_REASON_MAX) };
}

function parseAck(raw: unknown) {
  if (!isObj(raw) || typeof raw.sha !== "string" || typeof raw.rev !== "number" || !isContextMode(raw.mode)) throw bad("回执要 { rev, sha, mode: full|delta|same }");
  return { rev: raw.rev, sha: raw.sha, mode: raw.mode, room: typeof raw.room === "string" ? raw.room : "" };
}

async function userGet(c: ReqCtx): Promise<Response> {
  const grp = roomOf(c);
  return json(await viewOf(c.core, grp, userActor(c, grp)));
}

async function userPut(c: ReqCtx): Promise<Response> {
  const grp = roomOf(c);
  const p = parseSave(await readJson(c.req));
  const actor = userActor(c, grp);
  const r = await saveLayer(c.core, grp, p.level, p.text, p.reason, actor);
  return json({ ...r, view: await viewOf(c.core, grp, actor) } satisfies ContextSaveReply);
}

async function userDiff(c: ReqCtx): Promise<Response> {
  const grp = roomOf(c);
  const level = c.url.searchParams.get(Q_LEVEL);
  const rev = Number(c.url.searchParams.get(Q_REV));
  const slot = slotsOf(c.core, grp).find((s) => s.level === level);
  const rec = slot && Number.isInteger(rev) ? c.core.chats.context.get(slot.scope, rev) : null;
  if (!rec) throw new ApiFail(404, CODE_NOT_FOUND, ERR_NO_RESOURCE);
  return json(await diffOf(c.core, rec));
}

async function userAck(c: ReqCtx): Promise<Response> {
  const grp = roomOf(c);
  const a = parseAck(await readJson(c.req));
  const { actor } = userActor(c, grp);
  return json({ ok: true, ...ackLoad(c.core, grp, actor, a.rev, a.sha, a.mode) } satisfies ContextAckReply);
}

/** 生效版导出成 skill 包 (#2191): 两扇门共用, 只读, 不回执 (回执由真正装载的一方交)。 */
async function skillOf(core: Core, room: string): Promise<ContextSkillBundle> {
  const slots = slotsOf(core, room);
  const sha = shaOf(slots);
  const { text, sections } = sha ? await composeOf(core, slots) : { text: "", sections: [] };
  return contextSkill({ room, rev: revOf(slots), sha, text, sections });
}

async function userSkill(c: ReqCtx): Promise<Response> {
  return json(await skillOf(c.core, roomOf(c)));
}

export const CONTEXT_ROUTES: Route[] = [
  route(GET, PATH_CHAT_CONTEXT, ROOM, userGet),
  route(PUT, PATH_CHAT_CONTEXT, ROOM, userPut),
  route(GET, PATH_CHAT_CONTEXT_DIFF, ROOM, userDiff),
  route(POST, PATH_CHAT_CONTEXT_ACK, ROOM, userAck),
  route(GET, PATH_CHAT_CONTEXT_SKILL, ROOM, userSkill),
];

// 外接令牌在群里的身份按颁发人: 主人是群主, 子号看成员表
export function issuerRole(core: Core, uid: string, grp: string): RoomRole | null {
  return uid === core.users.ownerId() ? "owner" : (core.rooms.member(grp, uid)?.role ?? null);
}

export async function ctxWho(c: CtxReq, room: string): Promise<ContextUser> {
  const src = await ctxSource(c.core, c.grant, room);
  return { id: ctxSourceId(c.grant.id), name: src.name || c.grant.name };
}

export async function seenRoom(c: CtxReq, room: string): Promise<void> {
  const rd = await guardedReader(c);
  if (!room || !rd.sees(room)) throw roomDenied();
}

/** GET /ctx/context?room=&have=: have 等于当前指纹只回 same (不读正文, 0 字节); 否则全文与每节出处, CLI 本地做差。 */
async function ctxGet(c: CtxReq): Promise<Response> {
  const room = c.url.searchParams.get(Q_ROOM) ?? "";
  await seenRoom(c, room);
  const slots = slotsOf(c.core, room);
  const sha = shaOf(slots);
  const base = { room, rev: revOf(slots), sha };
  if (c.url.searchParams.get(Q_HAVE) === sha) return json({ ...base, same: true } satisfies CtxContextReply);
  const { text, sections } = await composeOf(c.core, slots);
  return json({ ...base, same: false, text, sections: sections.map(({ blocked: _b, ...s }) => s) } satisfies CtxContextReply);
}

async function ctxSkill(c: CtxReq): Promise<Response> {
  const room = c.url.searchParams.get(Q_ROOM) ?? "";
  await seenRoom(c, room);
  return json(await skillOf(c.core, room));
}

async function ctxAck(c: CtxReq): Promise<Response> {
  const a = parseAck(await readJson(c.req));
  await seenRoom(c, a.room);
  return json({ ok: true, ...ackLoad(c.core, a.room, await ctxWho(c, a.room), a.rev, a.sha, a.mode) } satisfies ContextAckReply);
}

async function ctxPut(c: CtxReq): Promise<Response> {
  const raw = await readJson(c.req);
  const room = isObj(raw) && typeof raw.room === "string" ? raw.room : "";
  await seenRoom(c, room);
  if (!c.grant.perms.includes(SEND)) throw new ApiFail(403, CODE_FORBIDDEN, ERR_CONTEXT_NEED_SEND);
  const p = parseSave(raw);
  const role = issuerRole(c.core, c.grant.uid, room);
  const r = await saveLayer(c.core, room, p.level, p.text, p.reason, { actor: await ctxWho(c, room), role, owner: false, via: "ctx" });
  const slots = slotsOf(c.core, room);
  return json({ ...r, room, rev: revOf(slots), sha: shaOf(slots) });
}

export const CTX_CONTEXT_ROUTES: { method: string; path: string; op: string; run: (c: CtxReq) => Promise<Response> }[] = [
  { method: GET, path: PATH_CTX_CONTEXT, op: "read.context", run: ctxGet },
  { method: GET, path: PATH_CTX_CONTEXT_SKILL, op: "read.context-skill", run: ctxSkill },
  { method: POST, path: PATH_CTX_CONTEXT_ACK, op: "read.context-ack", run: ctxAck },
  { method: PUT, path: PATH_CTX_CONTEXT, op: "msg.context-set", run: ctxPut },
];
