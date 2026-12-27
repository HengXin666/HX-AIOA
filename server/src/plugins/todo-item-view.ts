import { ITEM_CALL, TODO_SHARE_AREA, boardEnded, itemDueText, itemKey, itemPatchOf, todoAreaOf, todoEditView, todoItemOf, todoItemView, type BoardRow, type PluginView, type TodoInput, type TodoItem, type TodoItemRef, type ViewReply, REVIEW_VIEW_CALL, reviewDetailNodes } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN } from "../constants";
import { ApiFail } from "../http";
import { syncTodos } from "./api-todos";
import type { PluginContext, ViewArgs, ViewAt } from "./sdk/types";
import { REVIEW_NOT_CHECK, rowsOf } from "./todo-board-view";
import { move, reviewInputOf, reviewIsMain, type ReviewMove } from "./todo-review";
import type { TodoSvc } from "./todo-svc";

// 待办详情与编辑 (#1310): 借看板挂在 app.page 的那一项, ctx.path = todo/<群>/<id>; 界面在协议 todo-item-view.ts,
// 这里取数据, 判共享权限, 接动作; 写入走 TodoStore 与 syncTodos, 两端的本地副本经 pdata_sync 跟上
const ROLE_RO = "read";
// 详情里评审段的动作 -> 状态表上的一步
const REVIEW_CALLS_OF = new Map<string, ReviewMove>([REVIEW_VIEW_CALL.submit, REVIEW_VIEW_CALL.resubmit, REVIEW_VIEW_CALL.approve, REVIEW_VIEW_CALL.reject, REVIEW_VIEW_CALL.retract].map((c) => [c, c.slice(3) as ReviewMove]));
const bad = (msg: string) => new ApiFail(400, CODE_BAD_REQUEST, msg);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const quote = (s: string) => `\u2018${s}\u2019`;

/** 位置是详情就给出它指向哪条, 否则 null (仍是看板)。 */
export const itemAt = (at?: ViewAt): TodoItemRef | null => todoItemOf(at?.ctx.path);

type Src = { owner: string; rows: BoardRow[] };

/** 自己的, 或共享给我的所有者那份 (只看共享了的分区)。 */
function sourceOf(svc: TodoSvc, uid: string, ctx: PluginContext, ref: TodoItemRef): Src {
  if (!ref.owner || ref.owner === uid) return { owner: uid, rows: rowsOf(svc, uid) };
  const areas = new Set(ctx.shared(uid, TODO_SHARE_AREA).filter((s) => s.owner === ref.owner).map((s) => s.rid));
  return { owner: ref.owner, rows: rowsOf(svc, ref.owner).filter((r) => areas.has(todoAreaOf(r.t))) };
}

const roleOf = (uid: string, ctx: PluginContext, owner: string, area: string) => (owner === uid ? "owner" : ctx.access(uid, TODO_SHARE_AREA, area, owner));

/** 写共享来的行要所在分区 (改分区时新旧两个) 可编辑。 */
function guard(uid: string, ctx: PluginContext, owner: string, areas: string[]): void {
  for (const a of areas) {
    const role = roleOf(uid, ctx, owner, a);
    if (!role) throw new ApiFail(403, CODE_FORBIDDEN, "这条待办没有共享给你");
    if (role === ROLE_RO) throw new ApiFail(403, CODE_FORBIDDEN, "只读共享, 不能改");
  }
}

function put(svc: TodoSvc, ctx: PluginContext, owner: string, grp: string, input: TodoInput, now: number): TodoItem | undefined {
  const out = svc.todos.upsert(grp, [input], now, owner);
  if (typeof out === "string") throw bad(`没改成: ${out}`);
  if (out.rev) syncTodos(ctx.core(), grp, out.rev, owner);
  return out.todos[0];
}

function draw(svc: TodoSvc, uid: string, ctx: PluginContext, ref: TodoItemRef, now: number): PluginView {
  const src = sourceOf(svc, uid, ctx, ref);
  const r = src.rows.find((x) => x.key === itemKey(ref));
  const role = roleOf(uid, ctx, src.owner, r ? todoAreaOf(r.t) : todoAreaOf({ area: ref.area }));
  const ro = role !== "owner" && role !== "write";
  const v = todoItemView({ rows: src.rows, ref, now, ro });
  // 评审件 (#2025): 原话, 图, 链接, 选项, 流转与点头 / 驳回放在详情最上面
  return r?.t.review ? { ...v, nodes: [...reviewDetailNodes(r.t.review, now, reviewIsMain(ctx.core(), uid) && src.owner === uid, ro), ...v.nodes] } : v;
}

export function renderItem(svc: TodoSvc, uid: string, ctx: PluginContext, ref: TodoItemRef, now = Date.now()): PluginView {
  return draw(svc, uid, ctx, ref, now);
}

/** 完成一条: 周期待办提示排到了哪一期。 */
function doneToast(before: TodoItem, after: TodoItem | undefined, tz?: number): string {
  if (after && after.prevDue !== undefined && (after.runs ?? 0) > (before.runs ?? 0) && !boardEnded(after) && after.due !== undefined) return `已排到下一期 ${itemDueText(after.due, tz)}`;
  return `已完成${quote(before.title)}`;
}

/** 详情与编辑的动作: 改状态 / 优先级 / 重点, 勾选依赖流里的行, 进编辑 / 加子项 / 取消, 保存, 删除, 撤销上次完成。 */
export async function actItem(svc: TodoSvc, uid: string, call: string, args: ViewArgs, ctx: PluginContext, ref: TodoItemRef, now = Date.now()): Promise<ViewReply> {
  const src = sourceOf(svc, uid, ctx, ref);
  const self = src.rows.find((x) => x.key === itemKey(ref));
  const redraw = (toast?: string): ViewReply => ({ view: draw(svc, uid, ctx, ref, now), ...(toast ? { toast } : {}) });
  const need = (): BoardRow => {
    if (!self) throw bad("这条待办已经不在了, 关掉看看");
    return self;
  };
  const edit = (r: BoardRow) => guard(uid, ctx, src.owner, [todoAreaOf(r.t)]);
  const rv = REVIEW_CALLS_OF.get(call);
  if (rv) {
    const r = need();
    edit(r);
    const inp = reviewInputOf(args);
    if (typeof inp === "string") throw bad(inp);
    const core = ctx.core();
    const main = reviewIsMain(core, uid) && src.owner === uid;
    const out = await move(svc, core, src.owner, r.grp, r.t, rv, inp, core.users.get(uid)?.display || core.users.get(uid)?.name || uid, main, now);
    return redraw(out.toast);
  }
  switch (call) {
    case ITEM_CALL.open: {
      const r = src.rows.find((x) => x.key === str(args.id));
      if (!r) throw bad("这条待办已经不在了");
      return { view: todoItemView({ rows: src.rows, ref: { channel: r.grp, id: r.t.id, ...(ref.owner ? { owner: ref.owner } : {}) }, now }) };
    }
    case ITEM_CALL.check: {
      const r = src.rows.find((x) => x.key === str(args.id));
      if (!r) throw bad("这条待办已经不在了");
      if (r.t.review) throw bad(REVIEW_NOT_CHECK);
      edit(r);
      const reopen = boardEnded(r.t);
      const out = put(svc, ctx, src.owner, r.grp, { id: r.t.id, state: reopen ? "open" : "done" }, now);
      return redraw(reopen ? `已重新打开${quote(r.t.title)}` : doneToast(r.t, out));
    }
    case ITEM_CALL.set: {
      const r = need();
      edit(r);
      const state = str(args.state);
      const prio = Number(args.prio);
      const keep = r.t.state === "dropped" && state === "done";
      const input: TodoInput = { id: r.t.id, ...(keep || !state ? {} : { state: state as TodoItem["state"] }), ...([1, 2, 3].includes(prio) ? { prio: prio as TodoItem["prio"] } : {}) };
      const out = put(svc, ctx, src.owner, r.grp, input, now);
      return redraw(input.state === "done" && !boardEnded(r.t) ? doneToast(r.t, out) : undefined);
    }
    case ITEM_CALL.star: {
      const r = need();
      edit(r);
      put(svc, ctx, src.owner, r.grp, { id: r.t.id, star: r.t.star ? null : true }, now);
      return redraw(r.t.star ? "已取消重点" : "已标为重点");
    }
    case ITEM_CALL.edit: {
      const r = need();
      edit(r);
      return { view: todoEditView({ rows: src.rows, ref, now }, r.t) };
    }
    case ITEM_CALL.sub: {
      const r = need();
      edit(r);
      return { view: todoEditView({ rows: src.rows, ref, now }, null, { sub: r.t.id }) };
    }
    case ITEM_CALL.cancel:
      return redraw();
    case ITEM_CALL.save: {
      const sub = str(args.parent) && str(args.nid) ? { parent: str(args.parent), id: str(args.nid) } : null;
      const id = sub?.id ?? ref.id;
      const old = sub ? null : (src.rows.find((x) => x.key === itemKey({ channel: ref.channel, id }))?.t ?? null);
      if (!old && !sub && !ref.fresh) throw bad("这条待办已经不在了, 关掉看看");
      const patch = itemPatchOf(args, id, old, now);
      if (typeof patch === "string") throw bad(patch);
      const parent = sub?.parent ?? (old ? undefined : ref.parent);
      if (parent) patch.parent = parent;
      guard(uid, ctx, src.owner, [...new Set([...(old ? [todoAreaOf(old)] : []), todoAreaOf({ area: patch.area ?? undefined, repo: old?.repo })])]);
      put(svc, ctx, src.owner, ref.channel, patch, now);
      return redraw(old ? "已保存" : "已新建");
    }
    case ITEM_CALL.remove: {
      const r = need();
      edit(r);
      const rev = svc.todos.remove(r.grp, r.t.id, src.owner);
      if (rev) syncTodos(ctx.core(), r.grp, rev, src.owner);
      return { view: { v: 1, nodes: [{ t: "empty", text: `已删除${quote(r.t.title)}` }] }, toast: "已删除" };
    }
    case ITEM_CALL.undo: {
      const r = need();
      edit(r);
      const rev = svc.todos.undoRoll(r.grp, r.t.id, src.owner, now);
      if (!rev) throw bad("没有可撤销的上一期");
      syncTodos(ctx.core(), r.grp, rev, src.owner);
      return redraw(`截止退回 ${itemDueText(r.t.prevDue!)}`);
    }
    default:
      throw bad(`不认识的动作: ${call}`);
  }
}
