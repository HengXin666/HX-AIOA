import {
  applyReaction,
  type Envelope,
  FRAME_REACTION,
  globMatch,
  PATH_EVENT_REACTIONS,
  PATH_CTX_EVENT_REACTIONS,
  QUERY_EMOJI,
  type Reaction,
  type ReactionFrame,
  reactionEmoji,
  reactionFull,
  type ReactionsReply,
  type ReactionUser,
  REACTION_KINDS_MAX,
  type Scope,
} from "@hx-aioa/protocol";
import { canReadEv } from "./api-chats";
import { originOf } from "./api-events";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN, CODE_NOT_FOUND, DELETE, ERR_NO_RESOURCE, GET, PUT } from "./constants";
import { type Core, type Principal, ROOM, type ReqCtx, type Route, route } from "./core";
import { aop } from "./aop/run";
import { errCtxPermMissing } from "./ctx/constants";
import { ctxSource } from "./ctx/mention";
import { gone, guardedReader, roomDenied } from "./ctx/read";
import type { CtxReq } from "./ctx/route";
import { CtxReader } from "./ctx/view";
import { topicReach } from "./ctx/topic-scope";
import { ApiFail, json, readJson } from "./http";
import { authorOf, roleIn } from "./room-access";
import { groupOf } from "./store";

// 消息表情反应 (#999 片1): 存在事件本行, 原地改不换 seq; 贴 / 取消都过切点 message.reaction.set
const SEND_SCOPE: Scope = "messages:send";
const POINT = "message.reaction.set";
const ERR_EMOJI = "表情不合法: 只收一个表情";
const ERR_NOT_MEMBER = "不是这个群的成员, 不能贴表情";

/** 贴的人: 主人与群成员按账号, Agent 按来源 (要能在这个群发消息); 不是成员回 null。 */
export function reactorOf(core: Core, who: Principal, grp: string): ReactionUser | null {
  if (who.owner || who.member) {
    if (roleIn(core, who, grp) === null) return null;
    const id = authorOf(core, who)!;
    const u = core.users.get(id);
    return { id, name: u?.display || u?.name || id };
  }
  if (!who.key.scopes.includes(SEND_SCOPE) || !who.key.channels.some((p) => globMatch(p, grp))) return null;
  const src = originOf(core, who).source;
  return { id: src.id, name: src.name || src.id };
}

/** 切点 message.reaction.set 的 core: 原样放行。 */
export const reactionCore = async (x: { emoji: string }): Promise<{ skip?: boolean; emoji?: string }> => ({ emoji: x.emoji });

// 读得到的才算存在; 墓碑, 指标, 任务不能贴
async function target(core: Core, who: Principal, seq: number): Promise<{ ev: Envelope; grp: string }> {
  const ev = await core.store.bySeq(seq);
  const grp = ev ? groupOf(ev) : null;
  if (!ev || !grp || !canReadEv(core, who, ev)) throw new ApiFail(404, CODE_NOT_FOUND, ERR_NO_RESOURCE);
  return { ev, grp };
}

/** 贴上或取消; 已是这个状态时不写库不推帧 (幂等)。 */
export async function setReaction(core: Core, who: Principal, seq: number, raw: unknown, on: boolean): Promise<ReactionsReply> {
  const { ev, grp } = await target(core, who, seq);
  return applyAs(core, ev, grp, raw, on, () => reactorOf(core, who, grp));
}

// 已判过能读; 先验消息与表情, 再定贴的人 (不是成员 403), 最后过切点
async function applyAs(core: Core, ev: Envelope, grp: string, raw: unknown, on: boolean, userOf: () => ReactionUser | null | Promise<ReactionUser | null>): Promise<ReactionsReply> {
  const seq = ev.seq;
  if (ev.deleted || ev.kind !== "event") throw new ApiFail(400, CODE_BAD_REQUEST, "这条消息不能贴表情");
  const emoji = reactionEmoji(raw);
  if (!emoji) throw new ApiFail(400, CODE_BAD_REQUEST, ERR_EMOJI);
  const user = await userOf();
  if (!user) throw new ApiFail(403, CODE_FORBIDDEN, ERR_NOT_MEMBER);
  const out = await aop.run(core, POINT, { room: grp, seq, user, emoji, on }, reactionCore);
  const final = out.skip ? null : reactionEmoji(out.emoji ?? emoji);
  if (!final) return { seq, reactions: ev.reactions ?? [] };
  if (on && reactionFull(ev.reactions, final)) throw new ApiFail(400, CODE_BAD_REQUEST, `一条消息最多 ${REACTION_KINDS_MAX} 种表情`);
  const r = applyReaction(ev.reactions, user, final, on);
  if (!r.changed) return { seq, reactions: r.reactions };
  await save(core, ev, grp, r.reactions);
  return { seq, reactions: r.reactions };
}

async function save(core: Core, ev: Envelope, grp: string, reactions: Reaction[]): Promise<void> {
  const { reactions: _old, ...rest } = ev;
  const next = (reactions.length ? { ...rest, reactions } : rest) as Envelope;
  await core.store.rewrite(next);
  const frame: ReactionFrame = { t: FRAME_REACTION, channel: grp, seq: ev.seq, reactions };
  core.sockets.toEvAudience(next, frame);
}

const seqOf = (c: { params: string[] }): number => {
  const seq = Number.parseInt(decodeURIComponent(c.params[0] ?? ""), 10);
  if (!Number.isFinite(seq) || seq <= 0) throw new ApiFail(400, CODE_BAD_REQUEST, "seq 不合法");
  return seq;
};

const emojiIn = (body: unknown): unknown => (body && typeof body === "object" ? (body as { emoji?: unknown }).emoji : undefined);

async function putReaction(c: ReqCtx): Promise<Response> {
  return json(await setReaction(c.core, c.who, seqOf(c), emojiIn(await readJson(c.req)), true));
}

async function deleteReaction(c: ReqCtx): Promise<Response> {
  const seq = seqOf(c);
  const q = c.url.searchParams.get(QUERY_EMOJI);
  return json(await setReaction(c.core, c.who, seq, q ?? emojiIn(await readJson(c.req)), false));
}

async function getReactions(c: ReqCtx): Promise<Response> {
  const seq = seqOf(c);
  const reply: ReactionsReply = { seq, reactions: (await target(c.core, c.who, seq)).ev.reactions ?? [] };
  return json(reply);
}

export const REACTION_ROUTES: Route[] = [
  route(PUT, PATH_EVENT_REACTIONS, ROOM, putReaction),
  route(DELETE, PATH_EVENT_REACTIONS, ROOM, deleteReaction),
  route(GET, PATH_EVENT_REACTIONS, ROOM, getReactions),
];

// 外接令牌版 (#999 片3): 贴 / 取消要 send 权限且群在令牌范围里 (同 ctx send), 贴的人是它的机器人身份 ctx:<令牌 id>; 查同 ctx 读 (过 agent.read.guard)
async function ctxSet(c: CtxReq, raw: (seq: number) => Promise<unknown>, on: boolean): Promise<Response> {
  const { core, grant: g } = c;
  if (!g.perms.includes("send")) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing("send"));
  const seq = seqOf(c);
  const rd = new CtxReader(core, g, undefined, await topicReach(core, g));
  const ev = await core.store.bySeq(seq);
  const grp = ev ? groupOf(ev) : null;
  if (!ev || !grp) throw gone();
  if (!rd.sees(grp)) throw roomDenied();
  if (!await rd.msg(ev)) throw gone();
  const body = await raw(seq);
  return json(await applyAs(core, ev, grp, body, on, async () => {
    const src = await ctxSource(core, g, grp);
    return { id: src.id, name: src.name || src.id };
  }));
}

async function ctxGet(c: CtxReq): Promise<Response> {
  const seq = seqOf(c);
  const rd = await guardedReader(c);
  const ev = await c.core.store.bySeq(seq);
  const grp = ev ? groupOf(ev) : null;
  if (!ev || !grp || !rd.sees(grp) || !await rd.msg(ev)) throw gone();
  const reply: ReactionsReply = { seq, reactions: ev.reactions ?? [] };
  return json(reply);
}

export const CTX_REACTION_ROUTES: { method: string; path: string; op: string; run: (c: CtxReq) => Promise<Response> }[] = [
  { method: PUT, path: PATH_CTX_EVENT_REACTIONS, op: "msg.react", run: (c) => ctxSet(c, async () => emojiIn(await readJson(c.req)), true) },
  { method: DELETE, path: PATH_CTX_EVENT_REACTIONS, op: "msg.react", run: (c) => ctxSet(c, async () => c.url.searchParams.get(QUERY_EMOJI) ?? emojiIn(await readJson(c.req)), false) },
  { method: GET, path: PATH_CTX_EVENT_REACTIONS, op: "msg.reactions", run: ctxGet },
];
