import { BOARD_GROUP, CTX_TODOS_Q, TODO_PLUGIN, isTopicId, type CtxTodoList, type TodoItem } from "@hx-aioa/protocol";
import { CODE_FORBIDDEN, CODE_NOT_FOUND } from "../constants";
import { ApiFail, json } from "../http";
import { errCtxPermMissing } from "../ctx/constants";
import { bad, gone, guardedReader, noteRead, roomDenied } from "../ctx/read";
import type { CtxReq } from "../ctx/route";
import { topicReach } from "../ctx/topic-scope";
import { todoSvc } from "./todo-svc";
import { primeLedger, withLedgerRows } from "./todo-ledger";
import { linksTopic, topicReconcileOnRead } from "./todo-topic";

const READ = "read";
const WHAT = "读本群待办";
const ERR_TODO_OFF = "颁发人没有启用点子待办插件, 读不到待办";
const ERR_NEED_ROOM = "要给 room (群) 或 topic (议题 id)";

/**
 * GET /ctx/todos?room=<群>[&topic=<议题>] (#2149, op read.todos, 切点 op.read.todos.run): 要 read, 范围看得到该群 (同读议题的闸);
 * 回颁发人账号里这个群的待办, 加看板上关联到本群议题的活; 给了 topic 只回关联这个议题的。议题范围的令牌只能按它的议题读。
 */
export async function todosRead(c: CtxReq): Promise<Response> {
  const g = c.grant;
  if (!g.perms.includes(READ)) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing(READ));
  const q = c.url.searchParams;
  const rawTopic = q.get(CTX_TODOS_Q.topic);
  const topicId = rawTopic === null ? undefined : Number(rawTopic);
  if (topicId !== undefined && !isTopicId(topicId)) throw bad("topic 是议题 id (正整数)");
  const topic = topicId !== undefined ? c.core.chats.topics.get(topicId) : undefined;
  if (topicId !== undefined && !topic) throw gone();
  const room = topic?.room ?? q.get(CTX_TODOS_Q.room) ?? "";
  if (!room) throw bad(ERR_NEED_ROOM);
  const r = await topicReach(c.core, g);
  if (r && !r.stream && !(topic && r.topics.has(topic.id))) throw topic ? gone() : roomDenied();
  const rd = await guardedReader(c);
  if (!rd.sees(room)) throw topic ? gone() : roomDenied();
  noteRead(rd, room, WHAT);
  if (!c.core.kernel.isEnabled(g.uid, TODO_PLUGIN)) throw new ApiFail(404, CODE_NOT_FOUND, ERR_TODO_OFF);
  const svc = todoSvc(c.core);
  await topicReconcileOnRead(c.core, svc).catch((e: unknown) => console.warn("待办跟议题存量对账失败:", e)); // 读前先把已结 / 已点头的存量跟上 (#30355)
  const store = svc.todos;
  const inRoom = (t: TodoItem) => !!t.topic && c.core.chats.topics.get(t.topic)?.room === room;
  await primeLedger(svc, g.uid); // 原话即待办 (#2259): 本群主人原话生成的待办一并回
  const own = withLedgerRows(svc, g.uid, store.list(room, g.uid).map((item) => ({ grp: room, item })))
    .filter((x) => x.grp === room)
    .map((x) => x.item);
  const board = store.list(BOARD_GROUP, g.uid);
  const todos = topic ? [...own, ...board].filter((t) => linksTopic(t, topic.id)) : [...own, ...board.filter(inRoom)];
  return json({ room, ...(topic ? { topic: topic.id } : {}), todos } satisfies CtxTodoList);
}
