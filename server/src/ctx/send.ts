import { CTX_CID_MAX, MENTION_ALL, ctxSourceId, ctxTriggered, messageText, parseMentions, type CtxSendRequest, type CtxSendResult, type Envelope, type FeedData, type FileRef, type RouteInfo, type SourceRef } from "@hx-aioa/protocol";
import { messageInput } from "../api-events";
import { hopAfter, hopOf, implicitMentionsAllowed, isBotSource } from "../bots";
import { refOf } from "../chat";
import { resent } from "../cid";
import { CODE_FORBIDDEN } from "../constants";
import { ApiFail, json, readJson } from "../http";
import { joinOnSend } from "../projects/sync";
import { groupOf } from "../store";
import { CTX_TEXT_MAX, ERR_CTX_CAUSE, ERR_CTX_CID, ERR_CTX_PERM, ERR_CTX_REPLY, ERR_CTX_TEXT } from "./constants";
import { bad, gone, roomDenied } from "./read";
import type { CtxReq } from "./route";
import { ctxSource } from "./mention";
import { CtxReader } from "./view";

const ROUTE_ROOM: RouteInfo = { action: "push", channels: ["ws"], reason: "外接回帖" };
const ROUTE_SELF: RouteInfo = { action: "silent", channels: ["ws"], reason: "外接回帖" };
const ERR_MENTIONS = "mentions 需为账号 id 或 ctx:<id> 的列表";
// 一回合接成的正文最多分几条 (每条装满 CTX_TEXT_MAX 另起); 接续时段落间空一行
const TURN_PARTS_MAX = 20;
const TURN_SEP = "\n\n";

const seqOk = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;

function parse(raw: unknown): CtxSendRequest {
  const b = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  if (typeof b.room !== "string" || !b.room) throw bad("room 必填");
  if (typeof b.text !== "string" || !b.text.trim() || b.text.length > CTX_TEXT_MAX) throw bad(ERR_CTX_TEXT);
  if (b.reply !== undefined && !seqOk(b.reply)) throw bad(ERR_CTX_REPLY);
  if (b.cause !== undefined && !seqOk(b.cause)) throw bad(ERR_CTX_CAUSE);
  if (b.mentions !== undefined && !Array.isArray(b.mentions)) throw bad(ERR_MENTIONS);
  if (b.cid !== undefined && !(typeof b.cid === "string" && b.cid && b.cid.length <= CTX_CID_MAX)) throw bad(ERR_CTX_CID);
  // 机器人不能 @全体
  const mentions = parseMentions(b.mentions)?.filter((m) => m !== MENTION_ALL);
  return { room: b.room, text: b.text, ...(seqOk(b.reply) ? { reply: b.reply } : {}), ...(seqOk(b.cause) ? { cause: b.cause } : {}), ...(mentions?.length ? { mentions } : {}), ...(typeof b.cid === "string" ? { cid: b.cid } : {}) };
}

/**
 * 这条回帖的接力深度 (#330): 原因是 cause (须是触发过本令牌, 看得见的消息) 或本令牌在本群最近一次送达的触发, 再与被引用的取深的 + 1。
 * 不对的 cause 当没给, 不报错: --exec 里转到别的群回帖也照常发。
 */
function hopFor(c: CtxReq, room: string, cause: number | undefined, ref: Envelope | null): number {
  const rd = new CtxReader(c.core, c.grant);
  const ev = cause === undefined ? null : c.core.store.bySeq(cause);
  if (ev && !ev.deleted && ctxTriggered(ev, c.grant.id) && rd.msg(ev)) return hopAfter(ev, ref);
  const last = c.core.ctx.store.causeOf(c.grant.id, room);
  return Math.max(last?.hop ?? 0, hopOf(ref)) + 1;
}

/** 引用自动补的 @: 被引用的是人就 @ 他 (提醒用); 机器人作者引用机器人不补 (#321)。 */
function implicitOf(author: SourceRef, ref: Envelope): string | undefined {
  if (!ref.by) return undefined;
  return implicitMentionsAllowed(author) || !isBotSource(ref.source) ? ref.by : undefined;
}

/** 以机器人身份回帖; 显式 mentions 照发, 引用按 bots.ts 的规则补 @; 发到公开项目的群时颁发账号按 #259 自动加入。 */
export async function send(c: CtxReq): Promise<Response> {
  const g = c.grant;
  if (!g.perms.includes("send")) throw new ApiFail(403, CODE_FORBIDDEN, ERR_CTX_PERM);
  const body = parse(await readJson(c.req));
  const rd = new CtxReader(c.core, g);
  if (!rd.sees(body.room)) throw roomDenied();
  // 超时重发: 原样回原来那条, 不再落库, 触发与接力深度都不动
  const dup = body.cid ? resent(c.core, body.room, ctxSourceId(g.id), body.cid) : undefined;
  if (dup) return json({ seq: dup.seq, ts: dup.ts } satisfies CtxSendResult);
  const input = messageInput({ text: body.text });
  if (typeof input === "string") throw bad(input);
  input.channel = body.room;
  const core = c.core;
  const source = await ctxSource(core, g, body.room);
  const mentions = new Set(body.mentions);
  let ref: Envelope | null = null;
  if (body.reply !== undefined) {
    ref = core.store.bySeq(body.reply);
    if (!ref || groupOf(ref) !== body.room || !rd.msg(ref)) throw gone();
    input.reply = refOf(ref);
    const implicit = implicitOf(source, ref);
    if (implicit) mentions.add(implicit);
  }
  mentions.delete(source.id);
  if (mentions.size) input.mentions = [...mentions];
  input.hop = hopFor(c, body.room, body.cause, ref);
  if (!core.rooms.member(body.room, g.uid)) joinOnSend(core, body.room, g.uid);
  const shared = core.rooms.shared(body.room);
  const ev = await core.pipeline.fromInput(input, { source, ...(body.cid ? { cid: body.cid } : {}) }, shared ? ROUTE_ROOM : ROUTE_SELF);
  core.presence.sent(body.room, source.id);
  return json({ seq: ev.seq, ts: ev.ts } satisfies CtxSendResult);
}

/** 一回合的正文接在同一条消息上: key, key#2 ... 里最后一条还装得下就接在它后面 (原地更新, 保留引用), 装不下另起下一条。 */
function turnSlot(core: CtxReq["core"], sid: string, key: string, text: string): { key: string; text: string; prev?: Envelope } {
  const keyOf = (i: number) => (i === 1 ? key : `${key}#${i}`);
  let n = 0;
  let prev: Envelope | null = null;
  for (let i = 1; i <= TURN_PARTS_MAX; i++) {
    const ev = core.store.byDedupe(`${sid}|${keyOf(i)}`);
    if (!ev || ev.deleted) break;
    [n, prev] = [i, ev];
  }
  if (!prev) return { key, text };
  const merged = `${messageText(prev.kind, prev.kind === "event" ? prev.data : {})}${TURN_SEP}${text}`;
  return merged.length <= CTX_TEXT_MAX ? { key: keyOf(n), text: merged, prev } : { key: keyOf(n + 1), text };
}

/** 以授权的身份往群里发一条 (#641 网关回复归档, #672 桥接回发引用 reply, file 是回复里的附件, turn 给了就把同一回合的正文接成一条, feed 是回复里拆出的信息流 #705): 服务端内部用, 不查 send 权限, 群要在授权范围里。 */
export async function postAsGrant(core: CtxReq["core"], g: CtxReq["grant"], room: string, text: string, reply?: number, file?: FileRef, turn?: string, feed?: FeedData): Promise<boolean> {
  if (!new CtxReader(core, g).sees(room)) return false;
  const source = await ctxSource(core, g, room);
  const slot = turn ? turnSlot(core, source.id, turn, text) : { text };
  const input = messageInput({ text: slot.text.slice(0, CTX_TEXT_MAX), ...(feed ? { feed } : {}) });
  if (typeof input === "string") return false;
  input.channel = room;
  if ("key" in slot) input.dedupeKey = slot.key;
  // 带文件与人发图片 / 文件同一种结构 (data.file), 两端照常画成图片或文件卡片
  if (file && input.kind === "event") input.data = { ...input.data, file };
  const ref = reply === undefined ? null : core.store.bySeq(reply);
  if ("prev" in slot && slot.prev?.reply) input.reply = slot.prev.reply;
  else if (ref && groupOf(ref) === room && !ref.deleted) input.reply = refOf(ref);
  if (!core.rooms.member(room, g.uid)) joinOnSend(core, room, g.uid);
  await core.pipeline.fromInput(input, { source }, core.rooms.shared(room) ? ROUTE_ROOM : ROUTE_SELF);
  core.presence.sent(room, source.id);
  return true;
}
