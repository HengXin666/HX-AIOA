import { CTX_SOURCE_TYPE, MENTION_ALL, ctxMention, ctxSourceId, parseMentions, type CtxSendRequest, type CtxSendResult, type Envelope, type RouteInfo } from "@hx-aioa/protocol";
import { messageInput } from "../api-events";
import { refOf } from "../chat";
import { CODE_FORBIDDEN } from "../constants";
import { ApiFail, json, readJson } from "../http";
import { joinOnSend } from "../projects/sync";
import { groupOf } from "../store";
import { CTX_HOP_SCAN, CTX_TEXT_MAX, ERR_CTX_PERM, ERR_CTX_REPLY, ERR_CTX_TEXT } from "./constants";
import { bad, gone, roomDenied } from "./read";
import type { CtxReq } from "./route";
import { botName } from "./mention";
import { CtxReader } from "./view";

const ROUTE_ROOM: RouteInfo = { action: "push", channels: ["ws"], reason: "外接回帖" };
const ROUTE_SELF: RouteInfo = { action: "silent", channels: ["ws"], reason: "外接回帖" };
const ERR_MENTIONS = "mentions 需为账号 id 或 ctx:<id> 的列表";

function parse(raw: unknown): CtxSendRequest {
  const b = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  if (typeof b.room !== "string" || !b.room) throw bad("room 必填");
  if (typeof b.text !== "string" || !b.text.trim() || b.text.length > CTX_TEXT_MAX) throw bad(ERR_CTX_TEXT);
  if (b.reply !== undefined && !(typeof b.reply === "number" && Number.isSafeInteger(b.reply) && b.reply > 0)) throw bad(ERR_CTX_REPLY);
  if (b.mentions !== undefined && !Array.isArray(b.mentions)) throw bad(ERR_MENTIONS);
  // 机器人不能 @全体
  const mentions = parseMentions(b.mentions)?.filter((m) => m !== MENTION_ALL);
  return { room: b.room, text: b.text, ...(typeof b.reply === "number" ? { reply: b.reply } : {}), ...(mentions?.length ? { mentions } : {}) };
}

// 人发的算 0, 机器人发的取它记下的深度 (老消息没有记为 1)
const hopOf = (ev: Envelope | null | undefined): number => (ev?.source.type === CTX_SOURCE_TYPE ? (ev.hop ?? 1) : 0);

/** 这条回帖的接力深度: 被引用的消息与本群最近一条 @ 本机器人的消息, 取深的那个 + 1。 */
function hopFor(c: CtxReq, room: string, ref: Envelope | null): number {
  const me = ctxMention(c.grant.id);
  const recent = c.core.store.groupBefore(room, Number.MAX_SAFE_INTEGER, CTX_HOP_SCAN);
  const cause = recent.reverse().find((ev) => !ev.deleted && ev.mentions?.includes(me));
  return Math.max(hopOf(ref), hopOf(cause)) + 1;
}

/** 以机器人身份回帖; 显式 mentions 照发, 引用只自动 @ 被引用的人 (不 @ 机器人, #321); 发到公开项目的群时颁发账号按 #259 自动加入。 */
export async function send(c: CtxReq): Promise<Response> {
  const g = c.grant;
  if (!g.perms.includes("send")) throw new ApiFail(403, CODE_FORBIDDEN, ERR_CTX_PERM);
  const body = parse(await readJson(c.req));
  const rd = new CtxReader(c.core, g);
  if (!rd.sees(body.room)) throw roomDenied();
  const input = messageInput({ text: body.text });
  if (typeof input === "string") throw bad(input);
  input.channel = body.room;
  const mentions = new Set(body.mentions);
  let ref: Envelope | null = null;
  if (body.reply !== undefined) {
    ref = c.core.store.bySeq(body.reply);
    if (!ref || groupOf(ref) !== body.room || !rd.msg(ref)) throw gone();
    input.reply = refOf(ref);
    if (ref.by) mentions.add(ref.by);
  }
  mentions.delete(ctxSourceId(g.id));
  if (mentions.size) input.mentions = [...mentions];
  input.hop = hopFor(c, body.room, ref);
  const core = c.core;
  if (!core.rooms.member(body.room, g.uid)) joinOnSend(core, body.room, g.uid);
  const shared = core.rooms.shared(body.room);
  const source = { id: ctxSourceId(g.id), name: await botName(core, g), type: CTX_SOURCE_TYPE };
  const ev = await core.pipeline.fromInput(input, { source }, shared ? ROUTE_ROOM : ROUTE_SELF);
  core.presence.sent(body.room, source.id);
  return json({ seq: ev.seq, ts: ev.ts } satisfies CtxSendResult);
}
