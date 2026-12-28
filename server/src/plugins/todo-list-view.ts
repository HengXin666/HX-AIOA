import { SLOT_CHAT_PREFIX, TODO_LIST_CALL, boardEnded, itemDueText, todoChipsView, todoFocusView, todoItemHref, todoListView, type GroupName, type PluginView, type ViewReply } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST } from "../constants";
import { ApiFail } from "../http";
import { syncTodos } from "./api-todos";
import type { PluginContext, ViewArgs, ViewAt } from "./sdk/types";
import { REVIEW_NOT_CHECK, rowsOf } from "./todo-board-view";
import { ledgerGo } from "./todo-ledger";
import type { TodoSvc } from "./todo-svc";

// 精简列表, 重点待办卡与消息下挂的待办 (#1311): 界面在协议 todo-list-view.ts, 这里取本账号的待办并接动作;
// 勾选写回自己那份 (TodoStore + syncTodos), 点行回一个站内地址 (待办详情), 两端照点链接那样打开
const bad = (msg: string) => new ApiFail(400, CODE_BAD_REQUEST, msg);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const quote = (s: string) => `\u2018${s}\u2019`;

/** chat.message 的位置: ctx.path = chat/<群>; 不是就没有要画的。 */
export const chipsChannel = (at?: ViewAt): string | undefined => {
  const p = at?.ctx.path ?? "";
  return p.startsWith(SLOT_CHAT_PREFIX) && p.length > SLOT_CHAT_PREFIX.length ? p.slice(SLOT_CHAT_PREFIX.length) : undefined;
};

/** 精简列表次行的群名: 群标题, 没起名的写群 id (同两端原来的 titleOf)。 */
export const groupOf =
  (ctx: PluginContext): GroupName =>
  (grp) => {
    const c = ctx.core().chats.chat(grp);
    return c ? c.title || c.channel : undefined;
  };
export const renderList = (svc: TodoSvc, uid: string, now = Date.now(), group?: GroupName): PluginView => todoListView(rowsOf(svc, uid), now, group);
export const renderFocus = (svc: TodoSvc, uid: string, now = Date.now()): PluginView => todoFocusView(rowsOf(svc, uid), now);
export function renderChips(svc: TodoSvc, uid: string, at?: ViewAt, now = Date.now()): PluginView {
  const channel = chipsChannel(at);
  return channel ? todoChipsView(rowsOf(svc, uid), channel, now) : { v: 1, nodes: [], refresh: { data: true } };
}

/** 三个界面共用的动作: 勾选完成 / 重新打开自己那条 (周期待办由存储排到下一期), 点行去详情; 回包带重画的界面。 */
export function actList(svc: TodoSvc, uid: string, call: string, args: ViewArgs, ctx: PluginContext, redraw: () => PluginView, now = Date.now()): ViewReply {
  const r = rowsOf(svc, uid).find((x) => x.key === str(args.id));
  if (!r) throw bad("这条待办已经不在了, 刷新看看");
  if (call === TODO_LIST_CALL.open) return ledgerGo(r.grp, r.t) ?? { go: todoItemHref({ channel: r.grp, id: r.t.id }) };
  if (call !== TODO_LIST_CALL.check) throw bad(`不认识的动作: ${call}`);
  if (r.t.review) throw bad(REVIEW_NOT_CHECK);
  const reopen = boardEnded(r.t);
  const out = svc.todos.upsert(r.grp, [{ id: r.t.id, state: reopen ? "open" : "done" }], now, uid);
  if (typeof out === "string") throw bad(`没改成: ${out}`);
  if (out.rev) syncTodos(ctx.core(), r.grp, out.rev, uid);
  const after = rowsOf(svc, uid).find((x) => x.key === r.key)?.t;
  const next = !reopen && after && !boardEnded(after) && after.due !== undefined && after.due !== r.t.due ? after.due : undefined;
  const toast = reopen ? `已重新打开${quote(r.t.title)}` : next !== undefined ? `已排到下一期 ${itemDueText(next)}` : `已完成${quote(r.t.title)}`;
  return { view: redraw(), toast };
}
