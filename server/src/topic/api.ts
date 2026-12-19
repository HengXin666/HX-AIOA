import {
  PATH_CHAT_TOPIC,
  PATH_CHAT_TOPIC_ANCHOR,
  PATH_CHAT_TOPIC_CLOSE,
  PATH_CHAT_TOPIC_EDITS,
  PATH_CHAT_TOPIC_REVERT,
  PATH_CHAT_TOPICS,
  TOPIC_PAGE_DEFAULT,
  TOPIC_PAGE_MAX,
  TOPIC_Q,
  parseTopicClose,
  parseTopicCreate,
  parseTopicPatch,
  type Parsed,
  type TopicEdits,
} from "@hx-aioa/protocol";
import { canRead, ownAccount } from "../api-chats";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN, ERR_FORBIDDEN, GET, PATCH, POST } from "../constants";
import { ROOM, route, type Core, type ReqCtx, type Route } from "../core";
import { ApiFail, clampInt, json, pathParam, readJson } from "../http";
import { anchorOf, closeTopic, createTopic, listTopics, patchTopic, revertEdit, topicIn, topicPage, type TopicWho } from "./service";

// 人用的议题接口 (#830, docs/api/topics.md): 看得到群就看得到本群全部议题 (同读群消息), 群成员与主人能开, 改, 结
const forbidden = () => new ApiFail(403, CODE_FORBIDDEN, ERR_FORBIDDEN);
const room = (c: ReqCtx) => pathParam(c.params, 0);
const idOf = (c: ReqCtx, i: number) => Number(pathParam(c.params, i));

export function parsed<T>(r: Parsed<T>): T {
  if (!r.ok) throw new ApiFail(400, CODE_BAD_REQUEST, r.error);
  return r.value;
}

function reader(c: ReqCtx): string {
  const ch = room(c);
  if (!canRead(c.core, c.who, ch)) throw forbidden();
  return ch;
}

const nameOf = (core: Core, uid: string) => {
  const u = core.users.get(uid);
  return u ? u.display || u.name : uid;
};

/** 能开, 改, 结议题的人: 主人或子号 (接入 key 不行), 且读得到这个群。 */
function writer(c: ReqCtx): { ch: string; who: TopicWho } {
  const ch = reader(c);
  const uid = ownAccount(c);
  if (!uid) throw forbidden();
  return { ch, who: { by: uid, name: nameOf(c.core, uid) } };
}

async function list(c: ReqCtx): Promise<Response> {
  const ch = reader(c);
  return json(await listTopics(c.core, ch, ownAccount(c) ?? "", c.url.searchParams.get(TOPIC_Q.all) === "1"));
}

async function create(c: ReqCtx): Promise<Response> {
  const { ch, who } = writer(c);
  return json(await createTopic(c.core, ch, parsed(parseTopicCreate(await readJson(c.req))), who));
}

function get(c: ReqCtx): Response {
  const t = topicIn(c.core, reader(c), idOf(c, 1));
  const sp = c.url.searchParams;
  const before = clampInt(sp.get(TOPIC_Q.before), Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER) || Number.MAX_SAFE_INTEGER;
  return json({ ...topicPage(c.core, t, before, clampInt(sp.get(TOPIC_Q.limit), TOPIC_PAGE_DEFAULT, TOPIC_PAGE_MAX) || TOPIC_PAGE_DEFAULT), head: c.core.store.head() });
}

async function patch(c: ReqCtx): Promise<Response> {
  const { ch, who } = writer(c);
  return json(await patchTopic(c.core, topicIn(c.core, ch, idOf(c, 1)), parsed(parseTopicPatch(await readJson(c.req))), who));
}

async function close(c: ReqCtx): Promise<Response> {
  const { ch, who } = writer(c);
  return json(await closeTopic(c.core, topicIn(c.core, ch, idOf(c, 1)), parsed(parseTopicClose(await readJson(c.req))), who));
}

function edits(c: ReqCtx): Response {
  const t = topicIn(c.core, reader(c), idOf(c, 1));
  return json({ edits: c.core.chats.topics.edits(t.id) } satisfies TopicEdits);
}

async function revert(c: ReqCtx): Promise<Response> {
  const { ch, who } = writer(c);
  return json(await revertEdit(c.core, topicIn(c.core, ch, idOf(c, 1)), idOf(c, 2), who));
}

/** 开成议题的默认起点与勾选 (切点 topic.anchor.collect), 两端选择态用它预填。 */
async function anchor(c: ReqCtx): Promise<Response> {
  const { ch, who } = writer(c);
  const q = Number(c.url.searchParams.get(TOPIC_Q.quote));
  return json(await anchorOf(c.core, ch, who.by, Number.isSafeInteger(q) && q > 0 ? { quote: q } : {}));
}

export const TOPIC_ROUTES: Route[] = [
  route(GET, PATH_CHAT_TOPICS, ROOM, list),
  route(POST, PATH_CHAT_TOPICS, ROOM, create),
  route(GET, PATH_CHAT_TOPIC, ROOM, get),
  route(PATCH, PATH_CHAT_TOPIC, ROOM, patch),
  route(POST, PATH_CHAT_TOPIC_CLOSE, ROOM, close),
  route(GET, PATH_CHAT_TOPIC_EDITS, ROOM, edits),
  route(POST, PATH_CHAT_TOPIC_REVERT, ROOM, revert),
  route(GET, PATH_CHAT_TOPIC_ANCHOR, ROOM, anchor),
];
