import { TOPIC_PAGE_DEFAULT, TOPIC_PAGE_MAX, TOPIC_Q, ctxSourceId, parseTopicClose, parseTopicCreate, parseTopicPatch, renderTopicCard, topicLine, type Topic } from "@hx-aioa/protocol";
import { CODE_FORBIDDEN } from "../constants";
import { ApiFail, clampInt, json, readJson } from "../http";
import { parsed } from "../topic/api";
import { anchorOf, closeTopic, createTopic, listTopics, patchTopic, revertEdit, topicGone, topicPage, type TopicWho } from "../topic/service";
import { ERR_CTX_PERM } from "./constants";
import { gone, guardedReader, noteRead, roomDenied } from "./read";
import type { CtxReq } from "./route";
import { CtxReader, outOf, textRes } from "./view";

// 外接令牌的议题接口 (#830, docs/api/topics.md): 范围覆盖本群就能列和读 (过 agent.read.guard), 开, 改, 结要有 send 权限
const WHAT_TOPIC = "读议题";
const HIDDEN_HINT = (n: number) => `已结 ${n} 个, 加 all=1 列出`;

function writer(c: CtxReq, room: string): TopicWho {
  if (!c.grant.perms.includes("send")) throw new ApiFail(403, CODE_FORBIDDEN, ERR_CTX_PERM);
  if (!new CtxReader(c.core, c.grant).sees(room)) throw roomDenied();
  return { by: ctxSourceId(c.grant.id), name: c.grant.name };
}

/** 议题本身: 不存在或看不到它的群都当不存在。 */
function topicOf(c: CtxReq): Topic {
  const t = c.core.chats.topics.get(Number(c.params[0]));
  if (!t || !new CtxReader(c.core, c.grant).sees(t.room)) throw topicGone();
  return t;
}

export async function topics(c: CtxReq): Promise<Response> {
  const room = c.url.searchParams.get(TOPIC_Q.room) ?? "";
  const rd = await guardedReader(c);
  if (!rd.sees(room)) throw roomDenied();
  noteRead(rd, room, WHAT_TOPIC);
  const me = ctxSourceId(c.grant.id);
  const r = await listTopics(c.core, room, me, c.url.searchParams.get(TOPIC_Q.all) === "1", me);
  if (outOf(c.url).format === "json") return json(r);
  return textRes([...r.topics.map(topicLine), ...(r.hidden ? [HIDDEN_HINT(r.hidden)] : [])].join("\n"));
}

export async function topicCreate(c: CtxReq): Promise<Response> {
  const req = parsed(parseTopicCreate(await readJson(c.req), true));
  const room = req.room ?? "";
  return json(await createTopic(c.core, room, req, writer(c, room)));
}

/** 议题卡 + 议题里最近的消息 (翻页同 read: before=<seq>&limit=N); text 格式卡在前。 */
export async function topicRead(c: CtxReq): Promise<Response> {
  const t = topicOf(c);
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
  const t = topicOf(c);
  return json(await patchTopic(c.core, t, parsed(parseTopicPatch(await readJson(c.req))), writer(c, t.room)));
}

export async function topicClose(c: CtxReq): Promise<Response> {
  const t = topicOf(c);
  return json(await closeTopic(c.core, t, parsed(parseTopicClose(await readJson(c.req))), writer(c, t.room)));
}

export function topicEdits(c: CtxReq): Response {
  return json({ edits: c.core.chats.topics.edits(topicOf(c).id) });
}

export async function topicRevert(c: CtxReq): Promise<Response> {
  const t = topicOf(c);
  return json(await revertEdit(c.core, t, Number(c.params[1]), writer(c, t.room)));
}

export async function topicAnchor(c: CtxReq): Promise<Response> {
  const room = c.url.searchParams.get(TOPIC_Q.room) ?? "";
  const who = writer(c, room);
  const q = Number(c.url.searchParams.get(TOPIC_Q.quote));
  return json(await anchorOf(c.core, room, who.by, Number.isSafeInteger(q) && q > 0 ? { quote: q } : {}));
}
