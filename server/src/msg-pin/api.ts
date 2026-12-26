import {
  ctxSourceId,
  type Envelope,
  FRAME_MSG_PINS,
  type MsgPin,
  type MsgPinAllowIn,
  type MsgPinSetReply,
  type MsgPinsFrame,
  type MsgPinsReply,
  type MsgPinUser,
  MSG_PIN_MAX,
  MSG_PIN_TEXT_MAX,
  PATH_CHAT_MSG_PIN,
  PATH_CHAT_MSG_PINS,
  PATH_CTX_MSG_PIN,
  PATH_CTX_MSG_PINS,
  type RoomRole,
} from "@hx-aioa/protocol";
import { canRead, canReadEv } from "../api-chats";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN, CODE_NOT_FOUND, DELETE, ERR_NO_RESOURCE, GET, PUT } from "../constants";
import { type Core, ROOM, type ReqCtx, type Route, route } from "../core";
import { ctxSource } from "../ctx/mention";
import { gone, guardedReader, roomDenied } from "../ctx/read";
import type { CtxReq } from "../ctx/route";
import { topicReach } from "../ctx/topic-scope";
import { CtxReader } from "../ctx/view";
import { ApiFail, json } from "../http";
import { reactorOf } from "../reactions";
import { roleIn } from "../room-access";
import { groupOf } from "../store";
import { pinAllow, pinList } from "./points";

// 群内消息置顶 (#1033 片7) 的接口: 账号版按群路径, 外接令牌版按 seq; 能不能置顶只看切点 msg.pin.allow, 列表经 msg.pin.list
const QUERY_ROOM = "room";
const NOBODY: MsgPinUser = { id: "", name: "" };
// 推帧时看的人是整个群
const ROOM_VIEWER = "";
type Visible = (ev: Envelope) => boolean;
type Actor = Omit<MsgPinAllowIn, "room" | "seq" | "on"> & { viewer: string };

function previewOf(ev: Envelope): MsgPin["msg"] {
  const d = ev.data as { title?: string; summary?: string };
  return { from: ev.source.name || ev.source.id, text: (d.title || d.summary || "").slice(0, MSG_PIN_TEXT_MAX), ts: ev.ts };
}

// 撤回 / 删除了的, 读不到的不列, 行留着 (恢复可见时照旧在)
async function pinsOf(core: Core, grp: string, visible: Visible): Promise<MsgPin[]> {
  const out: MsgPin[] = [];
  for (const p of core.chats.msgPins.list(grp)) {
    const ev = await core.store.bySeq(p.seq);
    if (ev && !ev.deleted && groupOf(ev) === grp && visible(ev)) out.push({ ...p, msg: previewOf(ev) });
  }
  return out;
}

async function listReply(core: Core, room: string, viewer: string, visible: Visible): Promise<MsgPinsReply> {
  const { pins } = await pinList(core, { room, viewer, pins: await pinsOf(core, room, visible) });
  return { room, pins };
}

/** 置顶或取消; 已是这个状态时不写库不推帧 (幂等)。 */
async function setPin(core: Core, ev: Envelope, grp: string, actor: Actor, on: boolean, visible: Visible): Promise<MsgPinSetReply> {
  if (on && (ev.deleted || ev.kind !== "event")) throw new ApiFail(400, CODE_BAD_REQUEST, "这条消息不能置顶");
  const { viewer, ...who } = actor;
  const verdict = await pinAllow(core, { room: grp, seq: ev.seq, on, ...who });
  if (!verdict.allow) throw new ApiFail(403, CODE_FORBIDDEN, verdict.reason || ERR_NO_RESOURCE);
  const pins = core.chats.msgPins;
  if (on && pins.count(grp) >= MSG_PIN_MAX && !pins.list(grp).some((p) => p.seq === ev.seq)) throw new ApiFail(400, CODE_BAD_REQUEST, `一个群最多置顶 ${MSG_PIN_MAX} 条`);
  const changed = on ? pins.add(grp, ev.seq, actor.actor, Date.now()) : pins.remove(grp, ev.seq);
  if (changed) {
    const frame: MsgPinsFrame = { t: FRAME_MSG_PINS, channel: grp, pins: (await listReply(core, grp, ROOM_VIEWER, () => true)).pins };
    core.sockets.toEvAudience(ev, frame);
  }
  return { ...(await listReply(core, grp, viewer, visible)), seq: ev.seq, pinned: on, changed };
}

const seqOf = (raw: string | undefined): number => {
  const seq = Number.parseInt(decodeURIComponent(raw ?? ""), 10);
  if (!Number.isFinite(seq) || seq <= 0) throw new ApiFail(400, CODE_BAD_REQUEST, "seq 不合法");
  return seq;
};

const roomOf = (c: ReqCtx): string => {
  const grp = decodeURIComponent(c.params[0] ?? "");
  if (!grp || !canRead(c.core, c.who, grp)) throw new ApiFail(404, CODE_NOT_FOUND, ERR_NO_RESOURCE);
  return grp;
};

function userActor(c: ReqCtx, grp: string): Actor {
  const who = c.who;
  const actor = reactorOf(c.core, who, grp) ?? NOBODY;
  const user = who.owner || !!who.member;
  return { actor, role: roleIn(c.core, who, grp), via: user ? "user" : "key", perms: who.owner || who.member ? [] : [...who.key.scopes], viewer: actor.id };
}

async function userSet(c: ReqCtx, on: boolean): Promise<Response> {
  const grp = roomOf(c);
  const ev = await c.core.store.bySeq(seqOf(c.params[1]));
  if (!ev || groupOf(ev) !== grp || !canReadEv(c.core, c.who, ev)) throw new ApiFail(404, CODE_NOT_FOUND, ERR_NO_RESOURCE);
  return json(await setPin(c.core, ev, grp, userActor(c, grp), on, () => true));
}

async function userList(c: ReqCtx): Promise<Response> {
  const grp = roomOf(c);
  return json(await listReply(c.core, grp, userActor(c, grp).viewer, () => true));
}

export const MSG_PIN_ROUTES: Route[] = [
  route(GET, PATH_CHAT_MSG_PINS, ROOM, userList),
  route(PUT, PATH_CHAT_MSG_PIN, ROOM, (c) => userSet(c, true)),
  route(DELETE, PATH_CHAT_MSG_PIN, ROOM, (c) => userSet(c, false)),
];

// 外接令牌在群里的身份按颁发人: 主人在看得到的群里是群主 (ctxSees 已判过), 子号看成员表
function issuerRole(core: Core, uid: string, grp: string): RoomRole | null {
  return uid === core.users.ownerId() ? "owner" : (core.rooms.member(grp, uid)?.role ?? null);
}

async function ctxSet(c: CtxReq, on: boolean): Promise<Response> {
  const { core, grant: g } = c;
  const ev = await core.store.bySeq(seqOf(c.params[0]));
  const grp = ev ? groupOf(ev) : null;
  if (!ev || !grp) throw gone();
  const rd = new CtxReader(core, g, undefined, await topicReach(core, g));
  if (!rd.sees(grp)) throw roomDenied();
  if (!await rd.msg(ev) && on) throw gone();
  const src = await ctxSource(core, g, grp);
  const actor: Actor = { actor: { id: src.id, name: src.name || src.id }, role: issuerRole(core, g.uid, grp), via: "ctx", perms: [...g.perms], viewer: ctxSourceId(g.id) };
  return json(await setPin(core, ev, grp, actor, on, (x) => rd.shows(x)));
}

async function ctxList(c: CtxReq): Promise<Response> {
  const rd = await guardedReader(c);
  const room = c.url.searchParams.get(QUERY_ROOM) ?? "";
  if (!rd.sees(room)) throw roomDenied();
  return json(await listReply(c.core, room, ctxSourceId(c.grant.id), (ev) => rd.shows(ev)));
}

export const CTX_MSG_PIN_ROUTES: { method: string; path: string; op: string; run: (c: CtxReq) => Promise<Response> }[] = [
  { method: GET, path: PATH_CTX_MSG_PINS, op: "msg.pins", run: ctxList },
  { method: PUT, path: PATH_CTX_MSG_PIN, op: "msg.pin", run: (c) => ctxSet(c, true) },
  { method: DELETE, path: PATH_CTX_MSG_PIN, op: "msg.unpin", run: (c) => ctxSet(c, false) },
];
