import { MAX_TODOS, REVIEW_STATE_LABEL, parseTodoInput, reviewMissing, type TodoItem, type TodoState } from "@hx-aioa/protocol";
import { canRead } from "../api-chats";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN, ERR_FORBIDDEN } from "../constants";
import type { ReqCtx } from "../core";
import { ApiFail } from "../http";
import { canWriteTodos, syncTodos } from "./api-todos";
import { DEFAULT_TODO_CHANNEL } from "./ext";
import type { ActionFn } from "./sdk/types";
import { dayOf, todosMarkdown } from "./todo-md";
import { primeLedger, withLedgerRows } from "./todo-ledger";
import type { TodoSvc } from "./todo-svc";
import { actorOf, doneDeny } from "./todos";
import { move, reviewInputOf, type ReviewMove } from "./todo-review";

const REVIEW_AGENT_CALLS: ReviewMove[] = ["submit", "resubmit", "retract", "assign"];

// 待办的通用动作 (#1170, 清单 contributes.actions 不写 call 的三条): 原 MCP hx-aioa-todo 的三个工具搬到插件自己这里, 名字与入参不变
const ACTIVE = "active";
const DAY_MS = 86_400_000;
const bad = (t: string) => new ApiFail(400, CODE_BAD_REQUEST, t);

/** 动作落在哪个群: 外部接入 key 只有自己那个群; 其余身份可传 channel, 主人不传默认点子待办群, key 不传默认它所在的群; 再按读写权限判。 */
function channelOf(c: ReqCtx, args: Record<string, unknown>, write: boolean): string {
  const who = c.who;
  const asked = typeof args.channel === "string" && args.channel ? args.channel : c.url.searchParams.get("channel");
  const ch = !who.owner && !who.member && who.key.ext ? (who.key.channels[0] ?? null) : (asked ?? (who.owner || who.member ? DEFAULT_TODO_CHANNEL : (who.key.channels[0] ?? null)));
  const ok = ch && (write ? canWriteTodos(c.core, who, ch) : canWriteTodos(c.core, who, ch) || canRead(c.core, who, ch));
  if (!ok) throw new ApiFail(403, CODE_FORBIDDEN, ERR_FORBIDDEN);
  return ch;
}

const listTodos: ActionFn<TodoSvc> = async (svc, _uid, a, c) => {
  const channel = channelOf(c, a, false);
  // 原话即待办 (#2259): 本群主人原话生成的待办一并列出 (只读, 跟着落实走)
  const owner = c.core.users.ownerId();
  await primeLedger(svc, owner);
  const state = typeof a.state === "string" ? a.state : ACTIVE;
  const days = typeof a.days === "number" && a.days > 0 ? a.days : 0;
  const since = days ? dayOf(Date.now() - days * DAY_MS) : "";
  const manual = svc.todos.list(channel).map((item) => ({ grp: channel, item }));
  let todos: TodoItem[] = withLedgerRows(svc, owner, manual).filter((x) => x.grp === channel).map((x) => x.item);
  if (typeof a.repo === "string" && a.repo) todos = todos.filter((t) => t.repo?.toLowerCase() === (a.repo as string).toLowerCase());
  if (since) todos = todos.filter((t) => dayOf(t.created) >= since);
  if (state !== ACTIVE && state !== "all") todos = todos.filter((t) => t.state === (state as TodoState));
  return { text: todosMarkdown(c.core.chats.chat(channel)?.title || channel, todos, { all: state !== ACTIVE }) };
};

function write(svc: TodoSvc, c: ReqCtx, a: Record<string, unknown>, fresh: boolean) {
  const channel = channelOf(c, a, true);
  const { channel: _ch, ...rest } = a;
  const id = fresh ? `x-${Date.now().toString(36)}` : rest.id;
  const input = parseTodoInput({ ...rest, id });
  if (typeof input === "string") throw bad(input);
  if (fresh && svc.todos.list(channel).length >= MAX_TODOS) throw bad(`最多 ${MAX_TODOS} 条待办`);
  const prev = fresh ? null : svc.todos.get(channel, input.id);
  if (!fresh && !prev) throw bad(`没有待办 ${input.id}`);
  // 落定不等于完成 (#2310): Agent 勾已完成过 todo.done.check
  const deny = doneDeny(c.core, { uid: c.core.users.ownerId(), group: channel, id: input.id, ...actorOf(c.who), from: prev?.state, to: input.state, who: input.who === undefined ? prev?.who : (input.who ?? undefined) });
  if (deny) throw new ApiFail(403, CODE_FORBIDDEN, deny);
  const out = svc.todos.upsert(channel, [input]);
  if (typeof out === "string") throw bad(out);
  if (out.rev) syncTodos(c.core, channel, out.rev);
  return { id: input.id, text: fresh ? `已新增 ${input.id}` : out.rev ? `已更新 ${input.id}` : "没有变化" };
}

/** 评审件 (#2025): 负责人交图提交, 重提, 撤下, 换负责人, 看状态; 动作接口上 main 恒为假, 点头与驳回只能主人在界面上点。 */
const reviewItem: ActionFn<TodoSvc> = async (svc, _uid, a, c) => {
  const channel = channelOf(c, a, a.call !== "show");
  const t = typeof a.id === "string" ? svc.todos.get(channel, a.id) : null;
  if (!t?.review) throw bad(`没有评审件 ${String(a.id)}`);
  if (a.call === "show") return { id: t.id, review: t.review, missing: reviewMissing(t.review), text: `${t.title}: ${REVIEW_STATE_LABEL[t.review.st]} · L${t.review.lv} · 第 ${t.review.ver} 版` };
  if (!REVIEW_AGENT_CALLS.includes(a.call as ReviewMove)) throw bad(`call 只能是 show / ${REVIEW_AGENT_CALLS.join(" / ")}; 点头与驳回只有主人在界面上点`);
  const inp = reviewInputOf(a);
  if (typeof inp === "string") throw bad(inp);
  const by = c.who.owner ? c.who.user?.display || c.who.user?.name || "主人" : c.who.key.name || "Agent";
  const out = await move(svc, c.core, c.core.users.ownerId(), channel, t, a.call as ReviewMove, inp, by, false);
  return { id: t.id, review: out.item.review, text: out.toast };
};

export const TODO_ACTIONS: Record<string, ActionFn<TodoSvc>> = {
  review_item: reviewItem,
  list_todos: listTodos,
  add_todo: (svc, _uid, a, c) => write(svc, c, a, true),
  update_todo: (svc, _uid, a, c) => write(svc, c, a, false),
};
