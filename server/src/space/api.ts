import {
  FILE_REASON_MAX,
  isFileLevel,
  PATH_CHAT_SPACE,
  PATH_CHAT_SPACE_HISTORY,
  PATH_CHAT_SPACE_RAW,
  PATH_CTX_SPACE,
  PATH_CTX_SPACE_HISTORY,
  PATH_CTX_SPACE_RAW,
  type FileHistoryReply,
  type FileLevel,
  type FilePutReq,
} from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN, DELETE, GET, PUT } from "../constants";
import { ctxWho, issuerRole, roomOf, seenRoom, userActor } from "../context/api";
import { ERR_CONTEXT_NEED_SEND } from "../context/points";
import { type Core, ROOM, type ReqCtx, type Route, route } from "../core";
import type { CtxReq, CtxRouteDef } from "../ctx/route";
import { ApiFail, json, readJson } from "../http";
import { deleteFile, historyOf, putFile, rawOf, treeOf, type SpaceActor } from "./service";

// 作用域文件 (#2263, docs/api/space.md) 的接口: 每个接口一份处理, 两扇门 (账号走 /chats/{群}/space, 外接令牌走 /ctx/space?room=) 只管认群与身份; 判权只经切点 files.write.allow
const Q = { room: "room", have: "have", level: "level", path: "path", reason: "reason" } as const;
const SEND = "send";
const HEADER_SHA = "X-File-Sha";
const HEADER_REV = "X-File-Rev";
type Door = { core: Core; url: URL; room: string; actor: SpaceActor; body?: unknown };
type Handler = (d: Door) => Promise<Response>;

const bad = (text: string) => new ApiFail(400, CODE_BAD_REQUEST, text);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const reasonOf = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, FILE_REASON_MAX) : "");

function levelOf(v: unknown): FileLevel {
  if (!isFileLevel(v)) throw bad("level 只能是 project / domain / room / workspace");
  return v;
}

function target(d: Door): { level: FileLevel; path: string } {
  const sp = d.url.searchParams;
  return { level: levelOf(sp.get(Q.level)), path: sp.get(Q.path) ?? "" };
}

function parsePut(raw: unknown): FilePutReq {
  if (!isObj(raw) || typeof raw.path !== "string") throw bad("要 { level, path, text, reason }");
  if (typeof raw.text !== "string") throw bad("text 必须是字符串");
  return { level: levelOf(raw.level), path: raw.path, text: raw.text, reason: reasonOf(raw.reason) };
}

async function tree(d: Door): Promise<Response> {
  return json(await treeOf(d.core, d.room, d.actor, d.url.searchParams.get(Q.have)));
}

async function raw(d: Door): Promise<Response> {
  const t = target(d);
  const r = await rawOf(d.core, d.room, t.level, t.path);
  return new Response(r.text, { headers: { "Content-Type": "text/plain; charset=utf-8", [HEADER_SHA]: r.sha, [HEADER_REV]: String(r.rev) } });
}

async function history(d: Door): Promise<Response> {
  const t = target(d);
  return json({ history: historyOf(d.core, d.room, t.level, t.path) } satisfies FileHistoryReply);
}

async function put(d: Door): Promise<Response> {
  const p = parsePut(d.body);
  return json(await putFile(d.core, d.room, p.level, p.path, p.text, p.reason, d.actor));
}

async function remove(d: Door): Promise<Response> {
  const t = target(d);
  return json(await deleteFile(d.core, d.room, t.level, t.path, reasonOf(d.url.searchParams.get(Q.reason)), d.actor));
}

/** 账号门: 看得到群才行, 身份按账号或接入 key (同共享上下文)。 */
const viaChat =
  (h: Handler, write = false) =>
  async (c: ReqCtx): Promise<Response> => {
    const room = roomOf(c);
    return h({ core: c.core, url: c.url, room, actor: userActor(c, room), ...(write ? { body: await readJson(c.req) } : {}) });
  };

/** 外接令牌门: 群从 ?room= (PUT 先看请求体的 room) 取, 要在令牌范围里; 写还要 send, 角色按颁发人, 令牌权限带进切点 (skills/ 看 skills, #2313)。 */
const viaCtx =
  (h: Handler, write = false, body = false) =>
  async (c: CtxReq): Promise<Response> => {
    const raw = body ? await readJson(c.req) : undefined;
    const room = (body && isObj(raw) && typeof raw.room === "string" ? raw.room : "") || (c.url.searchParams.get(Q.room) ?? "");
    await seenRoom(c, room);
    if (write && !c.grant.perms.includes(SEND)) throw new ApiFail(403, CODE_FORBIDDEN, ERR_CONTEXT_NEED_SEND);
    const actor: SpaceActor = { actor: await ctxWho(c, room), role: issuerRole(c.core, c.grant.uid, room), owner: false, via: "ctx", perms: c.grant.perms };
    return h({ core: c.core, url: c.url, room, actor, ...(body ? { body: raw } : {}) });
  };

export const SCOPED_FILE_ROUTES: Route[] = [
  route(GET, PATH_CHAT_SPACE, ROOM, viaChat(tree)),
  route(GET, PATH_CHAT_SPACE_RAW, ROOM, viaChat(raw)),
  route(GET, PATH_CHAT_SPACE_HISTORY, ROOM, viaChat(history)),
  route(PUT, PATH_CHAT_SPACE, ROOM, viaChat(put, true)),
  route(DELETE, PATH_CHAT_SPACE, ROOM, viaChat(remove)),
];

export const CTX_SCOPED_FILE_ROUTES: CtxRouteDef[] = [
  { method: GET, path: PATH_CTX_SPACE, op: "read.space", run: viaCtx(tree) },
  { method: GET, path: PATH_CTX_SPACE_RAW, op: "read.space-raw", run: viaCtx(raw) },
  { method: GET, path: PATH_CTX_SPACE_HISTORY, op: "read.space-history", run: viaCtx(history) },
  { method: PUT, path: PATH_CTX_SPACE, op: "msg.space-put", run: viaCtx(put, true, true) },
  { method: DELETE, path: PATH_CTX_SPACE, op: "msg.space-delete", run: viaCtx(remove, true) },
];
