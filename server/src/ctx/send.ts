import { CTX_MENTION_PREFIX, CTX_SOURCE_TYPE, ctxSourceId, type CtxSendRequest, type CtxSendResult, type RouteInfo } from "@hx-aioa/protocol";
import { messageInput } from "../api-events";
import { refOf } from "../chat";
import { CODE_FORBIDDEN } from "../constants";
import { ApiFail, json, readJson } from "../http";
import { joinOnSend } from "../projects/sync";
import { groupOf } from "../store";
import { CTX_TEXT_MAX, ERR_CTX_PERM, ERR_CTX_REPLY, ERR_CTX_TEXT } from "./constants";
import { bad, gone, roomDenied } from "./read";
import type { CtxReq } from "./route";
import { botName } from "./mention";
import { CtxReader } from "./view";

const ROUTE_ROOM: RouteInfo = { action: "push", channels: ["ws"], reason: "外接回帖" };
const ROUTE_SELF: RouteInfo = { action: "silent", channels: ["ws"], reason: "外接回帖" };

function parse(raw: unknown): CtxSendRequest {
  const b = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  if (typeof b.room !== "string" || !b.room) throw bad("room 必填");
  if (typeof b.text !== "string" || !b.text.trim() || b.text.length > CTX_TEXT_MAX) throw bad(ERR_CTX_TEXT);
  if (b.reply !== undefined && !(typeof b.reply === "number" && Number.isSafeInteger(b.reply) && b.reply > 0)) throw bad(ERR_CTX_REPLY);
  return { room: b.room, text: b.text, ...(typeof b.reply === "number" ? { reply: b.reply } : {}) };
}

/** 以机器人身份回帖; 引用带被引用人的 @; 发到公开项目的群时颁发账号按 #259 自动加入。 */
export async function send(c: CtxReq): Promise<Response> {
  const g = c.grant;
  if (!g.perms.includes("send")) throw new ApiFail(403, CODE_FORBIDDEN, ERR_CTX_PERM);
  const body = parse(await readJson(c.req));
  const rd = new CtxReader(c.core, g);
  if (!rd.sees(body.room)) throw roomDenied();
  const input = messageInput({ text: body.text });
  if (typeof input === "string") throw bad(input);
  input.channel = body.room;
  if (body.reply !== undefined) {
    const ref = c.core.store.bySeq(body.reply);
    if (!ref || groupOf(ref) !== body.room || !rd.msg(ref)) throw gone();
    input.reply = refOf(ref);
    const at = ref.by ?? (ref.source.id.startsWith(CTX_MENTION_PREFIX) ? ref.source.id : undefined);
    if (at && at !== ctxSourceId(g.id)) input.mentions = [at];
  }
  const core = c.core;
  if (!core.rooms.member(body.room, g.uid)) joinOnSend(core, body.room, g.uid);
  const shared = core.rooms.shared(body.room);
  const source = { id: ctxSourceId(g.id), name: await botName(core, g), type: CTX_SOURCE_TYPE };
  const ev = await core.pipeline.fromInput(input, { source }, shared ? ROUTE_ROOM : ROUTE_SELF);
  core.presence.sent(body.room, source.id);
  return json({ seq: ev.seq, ts: ev.ts } satisfies CtxSendResult);
}
