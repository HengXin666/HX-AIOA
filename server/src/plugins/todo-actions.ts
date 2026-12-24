import { MAX_TODOS, parseTodoInput, type TodoItem, type TodoState } from "@hx-aioa/protocol";
import { canRead } from "../api-chats";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN, ERR_FORBIDDEN } from "../constants";
import type { ReqCtx } from "../core";
import { ApiFail } from "../http";
import { canWriteTodos, syncTodos } from "./api-todos";
import { DEFAULT_TODO_CHANNEL } from "./ext";
import type { ActionFn } from "./sdk/types";
import { dayOf, todosMarkdown } from "./todo-md";
import type { TodoSvc } from "./todo-svc";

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

const listTodos: ActionFn<TodoSvc> = (svc, _uid, a, c) => {
  const channel = channelOf(c, a, false);
  const state = typeof a.state === "string" ? a.state : ACTIVE;
  const days = typeof a.days === "number" && a.days > 0 ? a.days : 0;
  const since = days ? dayOf(Date.now() - days * DAY_MS) : "";
  let todos: TodoItem[] = svc.todos.list(channel);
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
  if (!fresh && !svc.todos.get(channel, input.id)) throw bad(`没有待办 ${input.id}`);
  const out = svc.todos.upsert(channel, [input]);
  if (typeof out === "string") throw bad(out);
  if (out.rev) syncTodos(c.core, channel, out.rev);
  return { id: input.id, text: fresh ? `已新增 ${input.id}` : out.rev ? `已更新 ${input.id}` : "没有变化" };
}

export const TODO_ACTIONS: Record<string, ActionFn<TodoSvc>> = {
  list_todos: listTodos,
  add_todo: (svc, _uid, a, c) => write(svc, c, a, true),
  update_todo: (svc, _uid, a, c) => write(svc, c, a, false),
};
