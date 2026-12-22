import { TOPIC_PAGE_DEFAULT, TOPIC_PAGE_MAX, TOPIC_Q, ctxSourceId, ctxTopicWriteCore, type TopicPatch, type TopicWriteOp, parseTopicClose, parseTopicCreate, parseTopicPatch, renderTopicCard, topicLine, type Topic } from "@hx-aioa/protocol";
import { CODE_FORBIDDEN } from "../constants";
import { ApiFail, clampInt, json, readJson } from "../http";
import { parsed } from "../topic/api";
import { anchorOf, closeTopic, createTopic, listTopics, patchTopic, revertEdit, topicGone, topicPage, type TopicWho } from "../topic/service";
import { errCtxPermMissing } from "./constants";
import { gone, guardedReader, noteRead, roomDenied } from "./read";
import type { CtxReq } from "./route";
import { CtxReader, outOf, textRes } from "./view";
import { topicReach } from "./topic-scope";
import { run } from "./grant-points";

// 外接令牌的议题接口 (#830, docs/api/topics.md): 范围覆盖本群就能列和读 (过 agent.read.guard), 开, 改, 结过切点 agent.topic.write (#862)
const WHAT_TOPIC = "读议题";
const HIDDEN_HINT = (n: number) => `已结 ${n} 个, 加 all=1 列出`;
const ERR_TOPIC_ONLY = "它只在接入它的议题里, 不能开新议题";

/** 写议题 (切点 agent.topic.write, #862): core 有 send 放行, 只读的只能改 @ 过它的议题 (mine) 的卡且不改状态。 */
async function writer(c: CtxReq, room: string, op: TopicWriteOp, t?: Topic, patch?: TopicPatch): Promise<TopicWho> {
  if (!new CtxReader(c.core, c.grant).sees(room)) throw roomDenied();
  const me = ctxSourceId(c.grant.id);
  const mine = !!t && !!topicPage(c.core, t, Number.MAX_SAFE_INTEGER, 1, me).topic.mine;
  const x = { grant: c.grant, room, op, mine, ...(t ? { topic: t } : {}), ...(patch ? { patch } : {}) };
  const out = await run(c.core, "agent.topic.write", x, async (y) => ({ allow: ctxTopicWriteCore({ perms: y.grant.perms, op: y.op, mine: y.mine, ...(y.patch ? { patch: y.patch } : {}) }) }));
  if (!out.allow) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing("send"));
  return { by: me, name: c.grant.name };
}

/** 开新议题与取起点: 议题范围 (#844) 读不到群流的不行。 */
async function opener(c: CtxReq, room: string, op: TopicWriteOp): Promise<TopicWho> {
  const r = await topicReach(c.core, c.grant);
  if (r && !r.stream) throw new ApiFail(403, CODE_FORBIDDEN, ERR_TOPIC_ONLY);
  return writer(c, room, op);
}

/** 议题本身: 不存在, 看不到它的群, 或不在议题范围 (#844) 里都当不存在。 */
async function topicOf(c: CtxReq): Promise<Topic> {
  const t = c.core.chats.topics.get(Number(c.params[0]));
  const r = await topicReach(c.core, c.grant);
  if (!t || !new CtxReader(c.core, c.grant, undefined, r).sees(t.room) || (r && !r.topics.has(t.id))) throw topicGone();
  return t;
}

export async function topics(c: CtxReq): Promise<Response> {
  const room = c.url.searchParams.get(TOPIC_Q.room) ?? "";
  const rd = await guardedReader(c);
  if (!rd.sees(room)) throw roomDenied();
  noteRead(rd, room, WHAT_TOPIC);
  const me = ctxSourceId(c.grant.id);
  const all = await listTopics(c.core, room, me, c.url.searchParams.get(TOPIC_Q.all) === "1", me);
  const reach = rd.reach;
  const r = reach && !reach.stream ? { topics: all.topics.filter((t) => reach.topics.has(t.id)), hidden: 0 } : all;
  if (outOf(c.url).format === "json") return json(r);
  return textRes([...r.topics.map(topicLine), ...(r.hidden ? [HIDDEN_HINT(r.hidden)] : [])].join("\n"));
}

export async function topicCreate(c: CtxReq): Promise<Response> {
  const req = parsed(parseTopicCreate(await readJson(c.req), true));
  const room = req.room ?? "";
  return json(await createTopic(c.core, room, req, await opener(c, room, "create")));
}

/** 议题卡 + 议题里最近的消息 (翻页同 read: before=<seq>&limit=N); text 格式卡在前。 */
export async function topicRead(c: CtxReq): Promise<Response> {
  const t = await topicOf(c);
  const rd = await guardedReader(c);
  if (!rd.sees(t.room)) throw gone();
  noteRead(rd, t.room, WHAT_TOPIC);
  const sp = c.url.searchParams;
  const before = clampInt(sp.get(TOPIC_Q.before), Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER) || Number.MAX_SAFE_INTEGER;
  const p = topicPage(c.core, t, before, clampInt(sp.get(TOPIC_Q.limit), TOPIC_PAGE_DEFAULT, TOPIC_PAGE_MAX) || TOPIC_PAGE_DEFAULT, ctxSourceId(c.grant.id));
  const out = outOf(c.url);
  const res = rd.page(rd.all(p.messages), out, { topic: p.topic });
  if (out.format === "json") return res;
  return new Response(`${renderTopicCard(p.topic)}\n${await res.text()}`, { headers: res.headers });
}

export async function topicPatch(c: CtxReq): Promise<Response> {
  const t = await topicOf(c);
  const patch = parsed(parseTopicPatch(await readJson(c.req)));
  return json(await patchTopic(c.core, t, patch, await writer(c, t.room, "patch", t, patch)));
}

export async function topicClose(c: CtxReq): Promise<Response> {
  const t = await topicOf(c);
  return json(await closeTopic(c.core, t, parsed(parseTopicClose(await readJson(c.req))), await writer(c, t.room, "close", t)));
}

export async function topicEdits(c: CtxReq): Promise<Response> {
  return json({ edits: c.core.chats.topics.edits((await topicOf(c)).id) });
}

export async function topicRevert(c: CtxReq): Promise<Response> {
  const t = await topicOf(c);
  return json(await revertEdit(c.core, t, Number(c.params[1]), await writer(c, t.room, "revert", t)));
}

export async function topicAnchor(c: CtxReq): Promise<Response> {
  const room = c.url.searchParams.get(TOPIC_Q.room) ?? "";
  const who = await opener(c, room, "anchor");
  const q = Number(c.url.searchParams.get(TOPIC_Q.quote));
  return json(await anchorOf(c.core, room, who.by, Number.isSafeInteger(q) && q > 0 ? { quote: q } : {}));
}
