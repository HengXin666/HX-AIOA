import { PATH_CHAT_THREAD, PATH_CHAT_THREAD_ESCALATE, PATH_CHAT_TOPIC_THREADS, PATH_CTX_THREAD_CLAIM, PATH_CTX_THREAD_ESCALATE, PATH_CTX_THREAD_INBOX, PATH_CTX_THREAD_MSGS, PATH_CTX_THREAD_ONE, PATH_CTX_TOPIC_THREADS, THREAD_ESCALATE_WHYS, THREAD_Q, THREAD_SAY_KINDS, THREAD_TEXT_MAX, parseThreadMsg, parseThreadOpen, threadCidOf, type Parsed, type Thread, type ThreadEscalateWhy, type Topic } from "@hx-aioa/protocol";
import { canRead, ownAccount } from "../api-chats";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN, CODE_NOT_FOUND, ERR_FORBIDDEN, GET, POST } from "../constants";
import { ROOM, route, type Core, type ReqCtx, type Route } from "../core";
import { ApiFail, clampInt, json, pathParam, readJson } from "../http";
import { errCtxPermMissing } from "./constants";
import type { CtxReq, CtxRouteDef } from "./route";
import { claimThread, listThreads, openThread, readThread, sayThread, takeInbox, threadById, threadFor, userThreadEscalate } from "./thread";
import { seesTopic } from "./thread-points";

// 协作线程接口 (#2425): Agent 走 /ctx (开, 发, 升级, 信箱, 读), 人走群路径 (读, 两端议题页的协作分段; 主人与子号能 "升级给我", #2567); 读的两扇门挂同一个处理函数
const ERR_TOPIC_GONE = "议题不存在, 或你看不到它";
const ERR_SAY_KIND = `thread say 只发 ${THREAD_SAY_KINDS.join(" / ")}; 升级用 thread escalate`;
const ERR_WHY = `why 只能是 ${THREAD_ESCALATE_WHYS.join(" / ")}`;
const MAX_SEQ = Number.MAX_SAFE_INTEGER;

function parsed<T>(r: Parsed<T>): T {
  if (!r.ok) throw new ApiFail(400, CODE_BAD_REQUEST, r.error);
  return r.value;
}

const needSend = (c: CtxReq) => {
  if (!c.grant.perms.includes("send")) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing("send"));
};

// who: 经令牌读的那把令牌 (升级收件人读过记已读, #2545); 人的门没有
type Door = { core: Core; url: URL; who?: string; topic(): Promise<Topic>; thread(): Promise<Thread> };

/** 令牌的门: 议题要在它读得到的范围里; 线程给它是一方的, 或发给它的升级 (#2545)。 */
const ctxDoor = (c: CtxReq): Door => ({
  core: c.core,
  url: c.url,
  who: c.grant.id,
  topic: async () => {
    const t = c.core.chats.topics.get(Number(pathParam(c.params, 0)));
    if (!t || !(await seesTopic(c.core, c.grant, t))) throw new ApiFail(404, CODE_NOT_FOUND, ERR_TOPIC_GONE);
    return t;
  },
  thread: async () => threadFor(c.core, decodeURIComponent(pathParam(c.params, 0)), c.grant.id, true),
});

/** 人的门: 看得到路径里的群, 议题与线程都在这个群。 */
const chatDoor = (c: ReqCtx): Door => {
  const room = () => {
    const ch = pathParam(c.params, 0);
    if (!canRead(c.core, c.who, ch)) throw new ApiFail(403, CODE_FORBIDDEN, ERR_FORBIDDEN);
    return ch;
  };
  return {
    core: c.core,
    url: c.url,
    topic: async () => {
      const ch = room();
      const t = c.core.chats.topics.get(Number(pathParam(c.params, 1)));
      if (!t || t.room !== ch) throw new ApiFail(404, CODE_NOT_FOUND, ERR_TOPIC_GONE);
      return t;
    },
    thread: async () => {
      const ch = room();
      const t = threadById(c.core, decodeURIComponent(pathParam(c.params, 1)));
      if (!t || c.core.chats.topics.get(t.topic)?.room !== ch) throw new ApiFail(404, CODE_NOT_FOUND, ERR_TOPIC_GONE);
      return t;
    },
  };
};

async function list(d: Door): Promise<Response> {
  return json(listThreads(d.core, (await d.topic()).id));
}

async function read(d: Door): Promise<Response> {
  const after = clampInt(d.url.searchParams.get(THREAD_Q.after), 0, MAX_SEQ);
  return json(readThread(d.core, await d.thread(), after, d.who));
}

async function open(c: CtxReq): Promise<Response> {
  needSend(c);
  const t = await ctxDoor(c).topic();
  return json(await openThread(c.core, c.grant, t, parsed(parseThreadOpen(await readJson(c.req)))));
}

async function say(c: CtxReq): Promise<Response> {
  needSend(c);
  const body = await readJson(c.req);
  const msg = parsed(parseThreadMsg(body));
  if (!THREAD_SAY_KINDS.includes(msg.kind)) throw new ApiFail(400, CODE_BAD_REQUEST, ERR_SAY_KIND);
  return json(await sayThread(c.core, c.grant, decodeURIComponent(pathParam(c.params, 0)), msg, threadCidOf(body)));
}

async function escalate(c: CtxReq): Promise<Response> {
  needSend(c);
  const b = (await readJson(c.req)) as Record<string, unknown> | null;
  const why = b?.why as ThreadEscalateWhy;
  if (!THREAD_ESCALATE_WHYS.includes(why)) throw new ApiFail(400, CODE_BAD_REQUEST, ERR_WHY);
  const text = typeof b?.text === "string" ? b.text.slice(0, THREAD_TEXT_MAX) : "";
  return json(await sayThread(c.core, c.grant, decodeURIComponent(pathParam(c.params, 0)), { kind: "escalate", why, to: "", text }, threadCidOf(b)));
}

async function claim(c: CtxReq): Promise<Response> {
  needSend(c);
  return json(await claimThread(c.core, c.grant, decodeURIComponent(pathParam(c.params, 0))));
}

/** 人点 "升级给我" (#2567): 主人与子号 (接入 key 不行), 线程在路径里的群。 */
async function escalateMine(c: ReqCtx): Promise<Response> {
  const uid = ownAccount(c);
  if (!uid) throw new ApiFail(403, CODE_FORBIDDEN, ERR_FORBIDDEN);
  const t = await chatDoor(c).thread();
  const b = (await readJson(c.req)) as Record<string, unknown> | null;
  const text = typeof b?.text === "string" ? b.text.slice(0, THREAD_TEXT_MAX) : "";
  return json(await userThreadEscalate(c.core, t, uid, text));
}

const inbox = async (c: CtxReq): Promise<Response> => json(takeInbox(c.core, c.grant));

const viaCtx = (h: (d: Door) => Promise<Response>) => (c: CtxReq) => h(ctxDoor(c));
const viaChat = (h: (d: Door) => Promise<Response>) => (c: ReqCtx) => h(chatDoor(c));

export const CTX_THREAD_ROUTES: CtxRouteDef[] = [
  { method: POST, path: PATH_CTX_TOPIC_THREADS, op: "thread.open", run: open },
  { method: GET, path: PATH_CTX_TOPIC_THREADS, op: "thread.list", run: viaCtx(list) },
  { method: POST, path: PATH_CTX_THREAD_INBOX, op: "thread.inbox", run: inbox },
  { method: GET, path: PATH_CTX_THREAD_ONE, op: "thread.read", run: viaCtx(read) },
  { method: POST, path: PATH_CTX_THREAD_MSGS, op: "thread.say", run: say },
  { method: POST, path: PATH_CTX_THREAD_ESCALATE, op: "thread.escalate", run: escalate },
  { method: POST, path: PATH_CTX_THREAD_CLAIM, op: "thread.claim", run: claim },
];

export const THREAD_ROUTES: Route[] = [route(GET, PATH_CHAT_TOPIC_THREADS, ROOM, viaChat(list)), route(GET, PATH_CHAT_THREAD, ROOM, viaChat(read)), route(POST, PATH_CHAT_THREAD_ESCALATE, ROOM, escalateMine)];
