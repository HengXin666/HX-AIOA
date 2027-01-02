import { CTX_CID_MAX, MENTION_ALL, bareTopicNums, ctxSourceId, ctxTriggered, parseMentions, parseMsgCard, turnApply, turnCarry, turnDup, turnFits, turnText, type CtxSendRequest, type CtxSendResult, type Envelope, type EventData, type EventInput, type FeedData, type MsgCard, type RouteInfo, type SourceRef, type MsgCardConv, type TurnHead, type TurnStep } from "@hx-aioa/protocol";
import { messageInput } from "../api-events";
import { attachRef } from "../files/api";
import { kbRefsForSend } from "./kb";
import { implicitMentionsAllowed, isBotSource } from "../bots";
import { answerHop } from "./receipt";
import { refOf } from "../chat";
import { aop } from "../aop/run";
import type { GrantPoints } from "./grant-points";
import { resent } from "../cid";
import { CODE_FORBIDDEN } from "../constants";
import { ApiFail, json, readJson } from "../http";
import { joinOnSend } from "../projects/sync";
import { groupOf } from "../store";
import { hintRoute } from "../rules/engine";
import { CTX_TEXT_MAX, ERR_CTX_CAUSE, ERR_CTX_CID, errCtxPermMissing, ERR_CTX_REPLY, ERR_CTX_TEXT } from "./constants";
import { bad, gone, roomDenied } from "./read";
import type { CtxReq } from "./route";
import { ctxSource } from "./mention";
import { CtxReader } from "./view";
import { topicForSend } from "../topic/service";
import { homeTopic, topicReach, topicReachStrict } from "./topic-scope";
import { loadTurn, storeTurn, type TurnSlot, type TurnWrite } from "./turn-store";

export const ROUTE_ROOM: RouteInfo = hintRoute("room", "外接回帖");
export const ROUTE_SELF: RouteInfo = hintRoute("quiet", "外接回帖");
const ERR_MENTIONS = "mentions 需为账号 id 或 ctx:<id> 的列表";
const ERR_TOPIC = "topic 须是议题 id";
const ERR_TOPIC_OUT = "它只能发进接入它的议题";
const ERR_FILE = "file 须是文件 id";
// 一回合最多几张卡 (一张装满 MAX_CARD_BYTES 另起); 卡里还没有正文时的摘要
const TURN_CARDS_MAX = 20;
const TURN_EMPTY = "…";

const seqOk = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;

function parse(raw: unknown): CtxSendRequest {
  const b = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  if (typeof b.room !== "string" || !b.room) throw bad("room 必填");
  if (typeof b.text !== "string" || !b.text.trim() || b.text.length > CTX_TEXT_MAX) throw bad(ERR_CTX_TEXT);
  if (b.reply !== undefined && !seqOk(b.reply)) throw bad(ERR_CTX_REPLY);
  if (b.cause !== undefined && !seqOk(b.cause)) throw bad(ERR_CTX_CAUSE);
  if (b.mentions !== undefined && !Array.isArray(b.mentions)) throw bad(ERR_MENTIONS);
  if (b.cid !== undefined && !(typeof b.cid === "string" && b.cid && b.cid.length <= CTX_CID_MAX)) throw bad(ERR_CTX_CID);
  if (b.topic !== undefined && !seqOk(b.topic)) throw bad(ERR_TOPIC);
  if (b.file !== undefined && !(typeof b.file === "string" && b.file)) throw bad(ERR_FILE);
  // 机器人不能 @全体: 在切点 agent.mention.parse 的 core 里滤
  const mentions = parseMentions(b.mentions);
  return { room: b.room, text: b.text, ...(seqOk(b.reply) ? { reply: b.reply } : {}), ...(seqOk(b.cause) ? { cause: b.cause } : {}), ...(mentions?.length ? { mentions } : {}), ...(typeof b.cid === "string" ? { cid: b.cid } : {}), ...(seqOk(b.topic) ? { topic: b.topic } : {}), ...(typeof b.file === "string" ? { file: b.file } : {}) };
}

/** 回帖默认进它回应的那条触发所在的议题 (#830): 原因取 cause, 没给取本令牌在本群最近一次送达的触发。 */
async function causeTopic(c: CtxReq, room: string, cause: number | undefined): Promise<number | undefined> {
  const seq = cause ?? c.core.ctx.store.causeOf(c.grant.id, room)?.seq;
  const t = seq ? (await c.core.store.bySeq(seq))?.topic : undefined;
  return t && c.core.chats.topics.get(t)?.room === room ? t : undefined;
}

/**
 * 这条回帖的接力深度 (#330): 原因是 cause (须是触发过本令牌, 看得见的消息) 或本令牌在本群最近一次送达的触发, 再与被引用的取深的 + 1。
 * 不对的 cause 当没给, 不报错: --exec 里转到别的群回帖也照常发。
 */
function hopFor(c: CtxReq, room: string, ev: Envelope | null, ref: Envelope | null): number {
  const rd = new CtxReader(c.core, c.grant);
  if (ev && !ev.deleted && ctxTriggered(ev, c.grant.id) && rd.shows(ev)) return Math.max(answerHop(ev), answerHop(ref)) + 1;
  const last = c.core.ctx.store.causeOf(c.grant.id, room);
  return Math.max(last?.hop ?? 0, answerHop(ref)) + 1; // 最近因果记的已是 answerHop (service.ts delivered / relayed)
}

/** 引用自动补的 @: 被引用的是人就 @ 他 (提醒用); 机器人作者引用机器人不补 (#321)。 */
function implicitOf(author: SourceRef, ref: Envelope): string | undefined {
  if (!ref.by) return undefined;
  return implicitMentionsAllowed(author) || !isBotSource(ref.source) ? ref.by : undefined;
}

type ParseIn = GrantPoints["agent.mention.parse"]["in"];
type ParseOut = GrantPoints["agent.mention.parse"]["out"];

/** 切点 agent.mention.parse 的 core (H17): 机器人不能 @全体, 引用按 bots.ts 的规则补 @, 不 @ 自己; 接力深度见 hopFor。 */
function parseCore(c: CtxReq, x: ParseIn, cause: Envelope | null): ParseOut {
  const mentions = new Set(x.mentions.filter((m) => m !== MENTION_ALL));
  const implicit = x.ref ? implicitOf(x.sender, x.ref) : undefined;
  if (implicit) mentions.add(implicit);
  mentions.delete(x.sender.id);
  return { mentions: [...mentions], hop: hopFor(c, x.room, cause, x.ref) };
}

/** 以机器人身份回帖; 显式 mentions 照发, 引用按 bots.ts 的规则补 @; 发到公开项目的群时颁发账号按 #259 自动加入。 */
export async function send(c: CtxReq): Promise<Response> {
  if (!c.grant.perms.includes("send")) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing("send"));
  return json(await sendAs(c, parse(await readJson(c.req))));
}

/** send 的本体, 请求已解析; extra 是服务端自己填的 data 字段 (如投票 #1033), 判权与议题规则同 send。 */
export async function sendAs(c: CtxReq, body: CtxSendRequest, extra?: Pick<EventData, "poll">): Promise<CtxSendResult> {
  const g = c.grant;
  if (!g.perms.includes("send")) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing("send"));
  const rd = new CtxReader(c.core, g, undefined, await topicReach(c.core, g));
  if (!rd.sees(body.room)) throw roomDenied();
  // 超时重发: 原样回原来那条, 不再落库, 触发与接力深度都不动
  const dup = body.cid ? await resent(c.core, body.room, ctxSourceId(g.id), body.cid) : undefined;
  if (dup) return { seq: dup.seq, ts: dup.ts, dup: true };
  const input = messageInput({ text: body.text });
  if (typeof input === "string") throw bad(input);
  input.channel = body.room;
  const core = c.core;
  // 附件 (#1033): 先经 ctx/files 传完; 只认本群或令牌看得到的群里的文件
  const file = attachRef(core, body.file, (grp) => grp === body.room || rd.sees(grp));
  if (typeof file === "string") throw bad(file);
  if (file && input.kind === "event") input.data = { ...input.data, file };
  const source = await ctxSource(core, g, body.room);
  let ref: Envelope | null = null;
  if (body.reply !== undefined) {
    ref = await core.store.bySeq(body.reply);
    if (!ref || groupOf(ref) !== body.room || !await rd.msg(ref)) throw gone();
    input.reply = refOf(ref);
  }
  // 切点 agent.mention.parse (#1168): 这条 @ 了谁, 接力多深; cause 是只读入参, 它那条在同步切点外先读
  const cause = body.cause === undefined ? null : await core.store.bySeq(body.cause);
  const at = aop.runSync(core, "agent.mention.parse", { grant: g, room: body.room, sender: source, mentions: body.mentions ?? [], ref, ...(body.cause !== undefined ? { cause: body.cause } : {}) }, (x) => parseCore(c, x, cause));
  if (at.mentions.length) input.mentions = at.mentions;
  input.hop = at.hop;
  // 议题范围 (#844): 没写议题进它的议题, 写了别的议题或要发群流拒收
  const topic = (body.topic ? topicForSend(core, body.room, body.topic) : await causeTopic(c, body.room, body.cause)) ?? homeTopic(rd.reach, g);
  if (rd.topicsOnly && !(topic && rd.reach?.topics.has(topic))) throw new ApiFail(403, CODE_FORBIDDEN, ERR_TOPIC_OUT);
  if (topic) input.topic = topic;
  // 知识库引用 (#953): 正文里的 [kb:..] 按这把令牌核对后挂进 data.kb, 正文不改
  const kb = await kbRefsForSend(core, g, body.room, body.text);
  if (kb) input.data = { ...input.data, kb };
  if (extra) input.data = { ...input.data, ...extra };
  if (!core.rooms.member(body.room, g.uid)) joinOnSend(core, body.room, g.uid);
  const shared = core.rooms.shared(body.room);
  const ev = await core.pipeline.fromInput(input, { source, ...(body.cid ? { cid: body.cid } : {}) }, shared ? ROUTE_ROOM : ROUTE_SELF);
  core.presence.sent(body.room, source.id);
  const heard = (ev.mentions ?? []).filter((id) => !at.mentions.includes(id)).map((id) => core.users.get(id)?.display || id);
  // 光秃议题号落库前已改写 (#2104, bot-mentions 切点 topic.ref.fix): 回包带改了哪些号, 回显用; 不用重发
  const saved = ev.kind === "event" ? (ev.data.summary ?? ev.data.title ?? "") : "";
  const left = new Set(bareTopicNums(saved));
  const fixed = bareTopicNums(body.text).filter((n) => !left.has(n));
  return { seq: ev.seq, ts: ev.ts, ...(heard.length ? { at: heard } : {}), ...(fixed.length ? { fixed } : {}) };
}

/** 以授权的身份往群里发一条 (#641 网关回复归档, hxoa 会话转发, feed 是桥接回复里拆出的信息流 #705, reply 是引用的那条): 服务端内部用, 不查 send 权限, 群要在授权范围里。 */
export async function postAsGrant(core: CtxReq["core"], g: CtxReq["grant"], room: string, text: string, feed?: FeedData, reply?: number): Promise<boolean> {
  if (!new CtxReader(core, g).sees(room)) return false;
  const source = await ctxSource(core, g, room);
  const input = messageInput({ text: text.slice(0, CTX_TEXT_MAX), ...(feed ? { feed } : {}) });
  const ref = reply === undefined ? null : await core.store.bySeq(reply);
  if (typeof input !== "string" && ref && groupOf(ref) === room && !ref.deleted) Object.assign(input, { reply: refOf(ref) }, ref.topic ? { topic: ref.topic } : {});
  if (typeof input === "string") return false;
  const home = homeTopic(topicReachStrict(core, g), g);
  if (home && !input.topic) input.topic = home;
  input.channel = room;
  if (!core.rooms.member(room, g.uid)) joinOnSend(core, room, g.uid);
  await core.pipeline.fromInput(input, { source }, core.rooms.shared(room) ? ROUTE_ROOM : ROUTE_SELF);
  core.presence.sent(room, source.id);
  return true;
}

type Slot = TurnSlot;
// durable (#1350): 进行中的卡这一步也落库, 只给加内容的一步 (append, insert, media), 动态与状态从不落
export type TurnOpt = { durable?: boolean };
const ADDS = new Set<TurnStep["op"]>(["append", "insert", "media"]);

/** 一回合的卡在 ev 里: key, key#2 ... 里还在的那几张 (一张装不下才有下一张); 切点 agent.turn.load 的 core。 */
export async function turnSlots(core: CtxReq["core"], sid: string, key: string): Promise<Slot[]> {
  const out: Slot[] = [];
  for (let i = 1; i <= TURN_CARDS_MAX; i++) {
    const k = i === 1 ? key : `${key}#${i}`;
    const ev = await core.store.byDedupe(`${sid}|${k}`);
    if (!ev || ev.deleted || ev.kind !== "event") break;
    const card = ev.data.card ? parseMsgCard(ev.data.card) : null;
    if (!card || typeof card === "string") break;
    out.push({ key: k, ev, card });
  }
  return out;
}

/** 回合卡盖上送进的网关会话 (#2120 一, 同 service.forward 选会话): 已盖的照旧, 只在同账号下补上后来才开的会话; 没接网关账号不盖。 */
export function turnConv(core: CtxReq["core"], g: CtxReq["grant"], room: string, had?: MsgCardConv): { conv?: MsgCardConv } {
  if (had?.projectId) return { conv: had };
  const t = g.target;
  if (!t?.accountId) return had ? { conv: had } : {};
  // 范围令牌以外的每群自开会话 (同 supplement.ownSessions)
  const projectId = g.scope.kind !== "room" ? core.ctx.store.session(g.id, room)?.projectId : t.projectId;
  if (had && had.accountId !== t.accountId) return { conv: had };
  return { conv: { grant: g.id, gateway: t.gateway, accountId: t.accountId, ...(projectId ? { projectId } : {}) } };
}

/**
 * 回合卡走一步 (#687, 切点 agent.mention.reply 的 core 调它): 卡按协议 turnApply 改, 同一个去重键原地更新 (保留引用); append 接在最后一张, 装不下另起下一张;
 * media 改装着那个附件的那张; settle 落定每张还在进行中的。reply 给了且是第一张时引用它。没有可改的返回 false。
 * 进行中的中间版只发实时帧 (#1350), opt.durable 且这一步加了内容时才原地落库。
 */
export async function postTurn(core: CtxReq["core"], g: CtxReq["grant"], room: string, key: string, step: TurnStep, head: Omit<TurnHead, "at">, reply?: number, now = Date.now(), opt: TurnOpt = {}): Promise<boolean> {
  if (!new CtxReader(core, g).sees(room)) return false;
  const source = await ctxSource(core, g, room);
  const slots = await loadTurn(core, { grant: g, room, sid: source.id, key });
  const at = slots[0]?.card.face?.at ?? now;
  const h: TurnHead = { ...head, at, ...turnConv(core, g, room, slots[0]?.card.face?.conv) };
  const writes: TurnWrite[] = [];
  // 动态 (#712): 写在最后一张; 还没有卡时开张 (回调前就看得到它在做什么), 清空动态不开张
  if (step.op === "live" && !slots.length && !step.text) return false;
  if (step.op === "append" || step.op === "insert" || (step.op === "live" && !slots.length)) {
    const last = slots.at(-1);
    // 接过的上游消息 (#2350): 不写不推, 当已接上 (盯梢据此推游标)
    if (turnDup(last?.card ?? null, step)) return true;
    const next = turnApply(last?.card ?? null, step, h, now);
    if (!last || turnFits(next)) writes.push({ key: last?.key ?? key, card: next, ...(last ? { prev: last.ev } : {}) });
    else if (slots.length < TURN_CARDS_MAX) writes.push({ key: `${key}#${slots.length + 1}`, card: turnApply(turnCarry(last.card), step, h, now) });
  } else {
    // 过程更新 (steps / plan / ask) 只改最后一张还在进行中的卡; 没有就不开张
    const open = [...slots].reverse().find((s) => s.card.state === "going");
    for (const s of slots) {
      const hit = step.op === "settle" ? s.card.state === "going" : step.op === "live" ? s === slots.at(-1) && s.card.state === "going" : step.op === "media" ? s.card.parts.some((p) => p.type === "media" && p.media.some((m) => m.id === step.id)) : s === open;
      if (hit) writes.push({ key: s.key, card: turnApply(s.card, step, h, now), prev: s.ev });
    }
  }
  if (!writes.length) return false;
  await storeTurn(core, { grant: g, room, key, source, writes, ref: reply ?? null, durable: !!opt.durable && ADDS.has(step.op), settle: step.op === "settle" });
  return true;
}

/** 回合卡接着的是线程消息 (#2595): 引用的那条是线程的一步, 或本身接着线程; 上一版已盖过的沿用。升级给人的不算。 */
export function threadReplyOf(ev: Envelope | null | undefined): { id: string } | undefined {
  if (!ev || ev.kind !== "event") return undefined;
  if (ev.data.threadReply) return { id: ev.data.threadReply.id };
  const t = ev.data.thread;
  return t && t.kind !== "escalate" ? { id: t.id } : undefined;
}

/** 一张回合卡写进群时的消息 (core 写 ev 与插件的进行中卡同一份): 议题与引用沿用上一版, 第一张引用 ref; 正文是卡里的正文, 还没有时一个省略号。 */
export async function turnInput(core: CtxReq["core"], g: CtxReq["grant"], room: string, key: string, w: TurnWrite, ref: Envelope | null): Promise<EventInput | null> {
  const input = messageInput({ text: (turnText(w.card) || TURN_EMPTY).slice(0, CTX_TEXT_MAX) });
  if (typeof input === "string" || input.kind !== "event") return null;
  input.channel = room;
  input.dedupeKey = w.key;
  const kb = await kbRefsForSend(core, g, room, turnText(w.card));
  const tr = threadReplyOf(w.prev ?? ref);
  input.data = { ...input.data, card: w.card, ...(kb ? { kb } : {}), ...(tr ? { threadReply: tr } : {}) };
  const topic = (w.prev ? w.prev.topic : ref && groupOf(ref) === room ? ref.topic : undefined) ?? homeTopic(topicReachStrict(core, g), g);
  if (topic) input.topic = topic;
  if (w.prev?.reply) input.reply = w.prev.reply;
  else if (w.key === key && ref && groupOf(ref) === room && !ref.deleted) input.reply = refOf(ref);
  return input;
}

/** 回合卡写这一路的路由: 共享的群响 (只走长连接), 自己的群静音; 回执同。 */
export const turnRoute = (core: CtxReq["core"], room: string): RouteInfo => (core.rooms.shared(room) ? ROUTE_ROOM : ROUTE_SELF);

/** 切点 agent.turn.store 的 core: 回合卡的几张按去重键写进 ev (postTurn 与休眠后重建 #1350 共用)。settle (#1463): 落定这一步原地写, seq 不变 (见 EventStore.settleInPlace)。 */
export async function writeTurn(core: CtxReq["core"], g: CtxReq["grant"], room: string, key: string, source: SourceRef, writes: TurnWrite[], ref: Envelope | null, durable = false, settle = false): Promise<void> {
  if (!core.rooms.member(room, g.uid)) joinOnSend(core, room, g.uid);
  for (const w of writes) {
    const input = await turnInput(core, g, room, key, w, ref);
    if (!input) continue;
    await core.pipeline.fromInput(input, { source }, turnRoute(core, room), { durable, settle });
  }
  core.presence.sent(room, source.id);
}
