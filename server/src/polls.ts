import { applyVote, type Envelope, FRAME_POLL, newPoll, parsePollCreate, PATH_CTX_EVENT_POLL, PATH_CTX_POLLS, type Poll, pollChoices, type PollFrame, type PollReply, pollText, type ReactionUser } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN, GET, POST, PUT } from "./constants";
import type { Core } from "./core";
import { aop } from "./aop/run";
import { errCtxPermMissing } from "./ctx/constants";
import { ctxSource } from "./ctx/mention";
import { bad, gone, guardedReader, roomDenied } from "./ctx/read";
import type { CtxReq } from "./ctx/route";
import { sendAs } from "./ctx/send";
import { CtxReader } from "./ctx/view";
import { topicReach } from "./ctx/topic-scope";
import { ApiFail, json, readJson } from "./http";
import { groupOf } from "./store";

// 投票 (#1033 片8): 发起是一条带 data.poll 的群消息 (走 ctx send 同一套判权与议题规则), 投票原地改这条不换 seq; 发起与投票各过一个切点
const CREATE = "message.poll.create";
const CAST = "message.poll.cast";
const ERR_SKIPPED = "投票被拦下了";
const ERR_NOT_POLL = "这条消息不是投票";

/** 切点 message.poll.create 的 core: 原样放行。 */
export const pollCreateCore = async (x: { question: string; options: string[]; multi: boolean }) => ({ question: x.question, options: x.options, multi: x.multi });
/** 切点 message.poll.cast 的 core: 原样放行。 */
export const pollCastCore = async (x: { choices: number[] }): Promise<{ skip?: boolean; choices?: number[] }> => ({ choices: x.choices });

const needSend = (c: CtxReq) => {
  if (!c.grant.perms.includes("send")) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing("send"));
};

async function voter(c: CtxReq, room: string): Promise<ReactionUser> {
  const src = await ctxSource(c.core, c.grant, room);
  return { id: src.id, name: src.name || src.id };
}

const pollOf = (ev: Envelope): Poll | undefined => (ev.kind === "event" && !ev.deleted ? ev.data.poll : undefined);

async function create(c: CtxReq): Promise<Response> {
  needSend(c);
  const req = parsePollCreate(await readJson(c.req));
  if (typeof req === "string") throw bad(req);
  if (!new CtxReader(c.core, c.grant, undefined, await topicReach(c.core, c.grant)).sees(req.room)) throw roomDenied();
  const user = await voter(c, req.room);
  const out = await aop.run(c.core, CREATE, { room: req.room, user, question: req.question, options: req.options, multi: req.multi }, pollCreateCore);
  if (out.skip) throw new ApiFail(403, CODE_FORBIDDEN, ERR_SKIPPED);
  // 切面改过的问题与选项再按边界规则核一遍
  const fin = parsePollCreate({ ...req, question: out.question ?? req.question, options: out.options ?? req.options, multi: out.multi ?? req.multi });
  if (typeof fin === "string") throw bad(fin);
  const poll = newPoll(fin, user.id);
  const sent = await sendAs(c, { room: fin.room, text: pollText(poll), ...(fin.topic ? { topic: fin.topic } : {}), ...(fin.reply ? { reply: fin.reply } : {}) }, { poll });
  return json({ seq: sent.seq, poll } satisfies PollReply);
}

const seqOf = (c: CtxReq): number => {
  const seq = Number.parseInt(decodeURIComponent(c.params[0] ?? ""), 10);
  if (!Number.isFinite(seq) || seq <= 0) throw new ApiFail(400, CODE_BAD_REQUEST, "seq 不合法");
  return seq;
};

async function cast(c: CtxReq): Promise<Response> {
  needSend(c);
  const { core, grant: g } = c;
  const seq = seqOf(c);
  const rd = new CtxReader(core, g, undefined, await topicReach(core, g));
  const ev = await core.store.bySeq(seq);
  const grp = ev ? groupOf(ev) : null;
  if (!ev || !grp) throw gone();
  if (!rd.sees(grp)) throw roomDenied();
  if (!await rd.msg(ev)) throw gone();
  const poll = pollOf(ev);
  if (!poll) throw bad(ERR_NOT_POLL);
  const choices = pollChoices(await readJson(c.req), poll);
  if (typeof choices === "string") throw bad(choices);
  const user = await voter(c, grp);
  const out = await aop.run(core, CAST, { room: grp, seq, user, choices }, pollCastCore);
  if (out.skip) throw new ApiFail(403, CODE_FORBIDDEN, ERR_SKIPPED);
  const fin = out.choices ? pollChoices({ choices: out.choices }, poll) : choices;
  if (typeof fin === "string") throw bad(fin);
  const r = applyVote(poll, user, fin);
  if (r.changed) await save(core, ev, grp, r.poll);
  return json({ seq, poll: r.poll } satisfies PollReply);
}

async function save(core: Core, ev: Envelope, grp: string, poll: Poll): Promise<void> {
  if (ev.kind !== "event") return;
  const next: Envelope = { ...ev, data: { ...ev.data, poll } };
  await core.store.rewrite(next);
  const frame: PollFrame = { t: FRAME_POLL, channel: grp, seq: ev.seq, poll };
  core.sockets.toEvAudience(next, frame);
}

async function show(c: CtxReq): Promise<Response> {
  const seq = seqOf(c);
  const rd = await guardedReader(c);
  const ev = await c.core.store.bySeq(seq);
  const grp = ev ? groupOf(ev) : null;
  if (!ev || !grp || !rd.sees(grp) || !await rd.msg(ev)) throw gone();
  const poll = pollOf(ev);
  if (!poll) throw bad(ERR_NOT_POLL);
  return json({ seq, poll } satisfies PollReply);
}

// 发起, 投票改票, 看结果都是 Agent 能力 msg.vote
const OP_VOTE = "msg.vote";
export const CTX_POLL_ROUTES: { method: string; path: string; op: string; run: (c: CtxReq) => Promise<Response> }[] = [
  { method: POST, path: PATH_CTX_POLLS, op: OP_VOTE, run: create },
  { method: PUT, path: PATH_CTX_EVENT_POLL, op: OP_VOTE, run: cast },
  { method: GET, path: PATH_CTX_EVENT_POLL, op: OP_VOTE, run: show },
];
