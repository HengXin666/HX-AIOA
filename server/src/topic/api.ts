import {
  PATH_CHAT_TOPIC,
  PATH_BINDINGS,
  PATH_BINDINGS_ARCHIVE,
  PATH_BINDINGS_EVIDENCE,
  PATH_BINDINGS_REVIEW,
  PATH_CHAT_TOPIC_ANCHOR,
  PATH_CHAT_TOPIC_BINDINGS,
  PATH_CHAT_TOPIC_CLOSE,
  PATH_CHAT_TOPIC_EDITS,
  PATH_CHAT_TOPIC_REVERT,
  PATH_CHAT_TOPICS,
  PATH_CTX_TOPIC,
  PATH_CTX_TOPIC_ANCHOR,
  PATH_CTX_TOPIC_CLOSE,
  PATH_CTX_TOPIC_EDITS,
  PATH_CTX_TOPIC_REVERT,
  PATH_CTX_TOPICS,
  PATH_TOPIC_REFS,
  TOPIC_PAGE_DEFAULT,
  TOPIC_REFS_Q,
  TOPIC_PAGE_MAX,
  TOPIC_Q,
  CTX_TOPIC_ROOM_HEADER,
  ctxSourceId,
  ctxTopicWriteCore,
  parseTopicClose,
  parseTopicCreate,
  parseTopicPatch,
  renderTopicCard,
  topicLine,
  type BindingList,
  type Envelope,
  type Parsed,
  type Topic,
  type TopicCreate,
  type TopicEdits,
  type TopicList,
  type TopicPatch,
  type TopicRefs,
  type TopicWriteOp,
  topicRefIds,
} from "@hx-aioa/protocol";
import { canRead, ownAccount } from "../api-chats";
import { aop } from "../aop/run";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN, ERR_FORBIDDEN, GET, PATCH, POST } from "../constants";
import { ROOM, route, type Core, type ReqCtx, type Route } from "../core";
import { errCtxPermMissing } from "../ctx/constants";
import { gone, guardedReader, noteRead, relayReadHeaders, roomDenied } from "../ctx/read";
import type { CtxReq, CtxRouteDef } from "../ctx/route";
import { topicReach } from "../ctx/topic-scope";
import { CtxReader, outOf, textRes } from "../ctx/view";
import { ApiFail, clampInt, json, pathParam, readJson } from "../http";
import { listBindings } from "./ledger";
import { archiveBinding, evidenceBinding, registerBinding, reviewBinding } from "./ledger-write";
import { unsortedOf } from "../converge/unsorted";
import { anchorOf, closeTopic, createTopic, listTopics, patchTopic, revertEdit, topicGone, topicIn, topicPage, type TopicWho } from "./service";

// 议题接口 (#830, docs/api/topics.md): 每个接口一份处理, 两扇门只管鉴权与出参;
// 人走群路径 (看得到群就读, 主人与子号能写), 外接令牌走 /ctx (读过 agent.read.guard, 写过 agent.topic.write, #862)
type Shown = { viewer: string; mention?: string; list(r: TopicList): Promise<Response> | Response; page(p: { topic: Topic; messages: Envelope[]; tomb?: boolean }, w?: { limit: number; newest: boolean }): Promise<Response> | Response };
type Door = {
  core: Core;
  req: Request;
  url: URL;
  /** 列表与取起点的群。 */
  room(): string;
  seeRoom(room: string): Promise<Shown>;
  /** 按 id 取议题; write 时先过写的闸。 */
  topic(write: boolean): Promise<Topic>;
  seeTopic(t: Topic): Promise<Shown>;
  writer(room: string, op: TopicWriteOp, t?: Topic, patch?: TopicPatch): Promise<TopicWho>;
  opener(room: string, op: TopicWriteOp): Promise<TopicWho>;
  created(): Promise<{ room: string; req: TopicCreate; who: TopicWho }>;
  editId(): number;
};
type Handler = (d: Door) => Promise<Response>;

function parsed<T>(r: Parsed<T>): T {
  if (!r.ok) throw new ApiFail(400, CODE_BAD_REQUEST, r.error);
  return r.value;
}

async function list(d: Door): Promise<Response> {
  const room = d.room();
  const s = await d.seeRoom(room);
  return s.list(await listTopics(d.core, room, s.viewer, d.url.searchParams.get(TOPIC_Q.all) === "1", s.mention));
}

async function create(d: Door): Promise<Response> {
  const { room, req, who } = await d.created();
  return json(await createTopic(d.core, room, req, who));
}

/** 议题卡 + 议题里最近的消息 (before=<seq>&limit=N)。 */
async function get(d: Door): Promise<Response> {
  const t = await d.topic(false);
  const s = await d.seeTopic(t);
  const sp = d.url.searchParams;
  const before = clampInt(sp.get(TOPIC_Q.before), Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER) || Number.MAX_SAFE_INTEGER;
  const limit = clampInt(sp.get(TOPIC_Q.limit), TOPIC_PAGE_DEFAULT, TOPIC_PAGE_MAX) || TOPIC_PAGE_DEFAULT;
  return s.page(await topicPage(d.core, t, before, limit, s.mention), { limit, newest: before === Number.MAX_SAFE_INTEGER });
}

async function patch(d: Door): Promise<Response> {
  const t = await d.topic(true);
  const p = parsed(parseTopicPatch(await readJson(d.req)));
  return json(await patchTopic(d.core, t, p, await d.writer(t.room, "patch", t, p)));
}

async function close(d: Door): Promise<Response> {
  const t = await d.topic(true);
  return json(await closeTopic(d.core, t, parsed(parseTopicClose(await readJson(d.req))), await d.writer(t.room, "close", t)));
}

async function edits(d: Door): Promise<Response> {
  const t = await d.topic(false);
  return json({ edits: d.core.chats.topics.edits(t.id) } satisfies TopicEdits);
}

/** 议题下的原话绑定 (#2169), 给落实 tab 读。 */
async function bindings(d: Door): Promise<Response> {
  const t = await d.topic(false);
  await d.seeTopic(t);
  return json({ bindings: d.core.chats.bindings.ofTopic(t.id) } satisfies BindingList);
}

async function revert(d: Door): Promise<Response> {
  const t = await d.topic(true);
  return json(await revertEdit(d.core, t, d.editId(), await d.writer(t.room, "revert", t)));
}

/** 开成议题的默认起点与勾选 (切点 topic.anchor.collect), 两端选择态用它预填。 */
async function anchor(d: Door): Promise<Response> {
  const room = d.room();
  const who = await d.opener(room, "anchor");
  const q = Number(d.url.searchParams.get(TOPIC_Q.quote));
  return json(await anchorOf(d.core, room, who.by, Number.isSafeInteger(q) && q > 0 ? { quote: q } : {}));
}

const forbidden = () => new ApiFail(403, CODE_FORBIDDEN, ERR_FORBIDDEN);

const nameOf = (core: Core, uid: string) => {
  const u = core.users.get(uid);
  return u ? u.display || u.name : uid;
};

/** 人的门: 读要看得到路径里的群; 写要是主人或子号 (接入 key 不行), 先过闸再看议题与正文。 */
function chatDoor(c: ReqCtx): Door {
  const reader = () => {
    const ch = pathParam(c.params, 0);
    if (!canRead(c.core, c.who, ch)) throw forbidden();
    return ch;
  };
  let w: { room: string; who: TopicWho } | undefined;
  const write = () => {
    if (w) return w;
    const room = reader();
    const uid = ownAccount(c);
    if (!uid) throw forbidden();
    return (w = { room, who: { by: uid, name: nameOf(c.core, uid), writer: uid === c.core.users.ownerId() ? "owner" : "member" } });
  };
  const viewer = ownAccount(c) ?? "";
  const shown: Shown = { viewer, list: (r) => json({ ...r, ...unsortedOf(c.core, pathParam(c.params, 0), viewer) }), page: async (p) => json({ ...p, head: await c.core.store.head() }) };
  return {
    core: c.core,
    req: c.req,
    url: c.url,
    room: () => pathParam(c.params, 0),
    seeRoom: async () => {
      reader();
      return shown;
    },
    topic: async (wr) => topicIn(c.core, wr ? write().room : reader(), Number(pathParam(c.params, 1))),
    seeTopic: async () => shown,
    writer: async () => write().who,
    opener: async () => write().who,
    created: async () => {
      const { room, who } = write();
      return { room, req: parsed(parseTopicCreate(await readJson(c.req))), who };
    },
    editId: () => Number(pathParam(c.params, 2)),
  };
}

export const WHAT_TOPIC = "读议题";
const HIDDEN_HINT = (n: number) => `已结 ${n} 个, 加 all=1 列出`;
const ERR_TOPIC_ONLY = "它只在接入它的议题里, 不能开新议题";

/** 外接令牌的门: 范围覆盖本群就能列和读; 议题范围 (#844) 只给它的议题, 不能开新议题; text 格式给 Agent 读。 */
function ctxDoor(c: CtxReq): Door {
  const me = ctxSourceId(c.grant.id);
  const shown = (rd: CtxReader, room: string): Shown => ({
    viewer: me,
    mention: me,
    list: (all) => {
      const reach = rd.reach;
      const r = reach && !reach.stream ? { topics: all.topics.filter((t) => reach.topics.has(t.id)), hidden: 0 } : all;
      // 读副本 (#1557): 有任务群时给到期时刻与要记跨群读的群
      if (outOf(c.url).format === "json") return relayReadHeaders(rd, json(r), room);
      return relayReadHeaders(rd, textRes([...r.topics.map(topicLine), ...(r.hidden ? [HIDDEN_HINT(r.hidden)] : [])].join("\n")), room);
    },
    page: async (p, w) => {
      const out = outOf(c.url);
      // 读副本按页增量 (#1794): 最新一页给窗口, 卡片前缀照文本格式; 取到撤回行不给 (占了取数名额, 副本补页条数对不上, #1849)
      const m = out.model && w?.newest && !p.tomb ? await rd.windowOf(p.messages) : null;
      const res = m ? rd.page(m.msgs, out, { topic: p.topic }, { win: m.win, limit: w!.limit, prefix: `${renderTopicCard(p.topic)}\n` }) : rd.page(await rd.all(p.messages), out, { topic: p.topic });
      // 读副本 (#21337) 按群作废这一页; 有任务群时 (#1557) 另给到期时刻与要记跨群读的群, 读防护随任务群变由 until 与 tasks 帧兜住
      res.headers.set(CTX_TOPIC_ROOM_HEADER, p.topic.room);
      await relayReadHeaders(rd, res, p.topic.room);
      if (out.format === "json" && !(out.model && !m)) return res;
      return new Response(`${renderTopicCard(p.topic)}\n${await res.text()}`, { headers: res.headers });
    },
  });
  const see = async (room: string, denied: () => ApiFail) => {
    const rd = await guardedReader(c);
    if (!rd.sees(room)) throw denied();
    noteRead(rd, room, WHAT_TOPIC);
    return shown(rd, room);
  };
  // core 有 send 放行; 只读的只能改 @ 过它的议题 (mine) 的卡且不改状态
  const writer = async (room: string, op: TopicWriteOp, t?: Topic, patch?: TopicPatch): Promise<TopicWho> => {
    if (!new CtxReader(c.core, c.grant).sees(room)) throw roomDenied();
    const mine = !!t && !!(await topicPage(c.core, t, Number.MAX_SAFE_INTEGER, 1, me)).topic.mine;
    const x = { grant: c.grant, room, op, mine, ...(t ? { topic: t } : {}), ...(patch ? { patch } : {}) };
    const out = await aop.run(c.core, "agent.topic.write", x, async (y) => ({ allow: ctxTopicWriteCore({ perms: y.grant.perms, op: y.op, mine: y.mine, ...(y.patch ? { patch: y.patch } : {}) }) }));
    if (!out.allow) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing("send"));
    return { by: me, name: c.grant.name, writer: "agent" };
  };
  const opener = async (room: string, op: TopicWriteOp) => {
    const r = await topicReach(c.core, c.grant);
    if (r && !r.stream) throw new ApiFail(403, CODE_FORBIDDEN, ERR_TOPIC_ONLY);
    return writer(room, op);
  };
  return {
    core: c.core,
    req: c.req,
    url: c.url,
    room: () => c.url.searchParams.get(TOPIC_Q.room) ?? "",
    seeRoom: (room) => see(room, roomDenied),
    // 不存在, 看不到它的群, 或不在议题范围里都当不存在
    topic: async () => {
      const t = c.core.chats.topics.get(Number(c.params[0]));
      const r = await topicReach(c.core, c.grant);
      if (!t || !new CtxReader(c.core, c.grant, undefined, r).sees(t.room) || (r && !r.topics.has(t.id))) throw topicGone();
      return t;
    },
    seeTopic: (t) => see(t.room, gone),
    writer,
    opener,
    created: async () => {
      const req = parsed(parseTopicCreate(await readJson(c.req), true));
      const room = req.room ?? "";
      return { room, req, who: await opener(room, "create") };
    },
    editId: () => Number(c.params[1]),
  };
}

/** 聊天里 议题#号 的胶囊 (#1782; #1838 带上主分类 tag): 按号批量查, 切点 topic.ref.resolve 的 core 只留读得到的群里的; 不存在与看不到一样不返回, 不露有没有。 */
async function refs(c: ReqCtx): Promise<Response> {
  const topics = topicRefIds(c.url.searchParams.get(TOPIC_REFS_Q)).flatMap((id) => c.core.chats.topics.get(id) ?? []);
  const out = await aop.run(c.core, "topic.ref.resolve", { viewer: ownAccount(c) ?? "", topics }, async (y) => ({
    refs: y.topics.filter((t) => canRead(c.core, c.who, t.room)).map((t) => ({ id: t.id, room: t.room, title: t.title, status: t.status, ...(t.tag ? { tag: t.tag } : {}) })),
  }));
  return json({ refs: out.refs } satisfies TopicRefs);
}

const viaChat = (h: Handler) => (c: ReqCtx) => h(chatDoor(c));
const viaCtx = (h: Handler) => (c: CtxReq) => h(ctxDoor(c));

export const TOPIC_ROUTES: Route[] = [
  route(GET, PATH_CHAT_TOPICS, ROOM, viaChat(list)),
  route(POST, PATH_CHAT_TOPICS, ROOM, viaChat(create)),
  route(GET, PATH_CHAT_TOPIC, ROOM, viaChat(get)),
  route(PATCH, PATH_CHAT_TOPIC, ROOM, viaChat(patch)),
  route(POST, PATH_CHAT_TOPIC_CLOSE, ROOM, viaChat(close)),
  route(GET, PATH_CHAT_TOPIC_EDITS, ROOM, viaChat(edits)),
  route(POST, PATH_CHAT_TOPIC_REVERT, ROOM, viaChat(revert)),
  route(GET, PATH_CHAT_TOPIC_ANCHOR, ROOM, viaChat(anchor)),
  route(GET, PATH_CHAT_TOPIC_BINDINGS, ROOM, viaChat(bindings)),
  route(GET, PATH_TOPIC_REFS, ROOM, refs),
  route(GET, PATH_BINDINGS, ROOM, listBindings),
  route(POST, PATH_BINDINGS, ROOM, registerBinding),
  route(POST, PATH_BINDINGS_REVIEW, ROOM, reviewBinding),
  route(POST, PATH_BINDINGS_EVIDENCE, ROOM, evidenceBinding),
  route(POST, PATH_BINDINGS_ARCHIVE, ROOM, archiveBinding),
];

export const CTX_TOPIC_ROUTES: CtxRouteDef[] = [
  { method: GET, path: PATH_CTX_TOPICS, op: "topic.list", run: viaCtx(list) },
  { method: POST, path: PATH_CTX_TOPICS, op: "topic.create", run: viaCtx(create) },
  { method: GET, path: PATH_CTX_TOPIC, op: "topic.read", run: viaCtx(get) },
  { method: PATCH, path: PATH_CTX_TOPIC, op: "topic.update", run: viaCtx(patch) },
  { method: POST, path: PATH_CTX_TOPIC_CLOSE, op: "topic.close", run: viaCtx(close) },
  { method: GET, path: PATH_CTX_TOPIC_EDITS, op: "topic.revert", run: viaCtx(edits) },
  { method: POST, path: PATH_CTX_TOPIC_REVERT, op: "topic.revert", run: viaCtx(revert) },
  { method: GET, path: PATH_CTX_TOPIC_ANCHOR, op: "topic.create", run: viaCtx(anchor) },
];
