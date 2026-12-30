import { MAX_VIEW_LIST, TODO_SHARE_AREA, todoAreaOf, todoEnded, type PluginView, type TodoItem, type ViewNode, type ViewReply, type TodoState, type ViewRow } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN } from "../constants";
import { ApiFail } from "../http";
import { syncTodos } from "./api-todos";
import type { PluginContext, ViewArgs } from "./sdk/types";
import { ui } from "./sdk/view";
import type { TodoSvc } from "./todo-svc";

// 共享给我的待办 (#1362, 共享见 #204): 原来安卓按插件 id 手写的共享待办抽屉 (直调 pdata ?owner=), 现在由待办插件出, 挂插件空间面板 space.panel;
// 每个 (所有者, 分区) 一组, 可编辑的行能勾完成 / 重新打开, 只读的只能看; 读写前都按 ctx.access 判, 写走所有者那份的同一套规则
export const SHARED_CALL = { toggle: "toggle" } as const;
const ROLE_TEXT = { read: "只读", write: "可编辑" } as const;
const STATE_TEXT: Record<TodoState, string> = { open: "待办", hold: "搁置", doing: "在做", needs_verify: "待验收", done: "已完成", dropped: "已放弃" };

const bad = (msg: string) => new ApiFail(400, CODE_BAD_REQUEST, msg);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const quote = (s: string) => `\u2018${s}\u2019`;
const nameOf = (ctx: PluginContext, uid: string) => {
  const u = ctx.core().users.get(uid);
  return u ? u.display || u.name : uid;
};

type Line = { grp: string; t: TodoItem };

function rowOf(owner: string, l: Line, write: boolean): ViewRow {
  const done = todoEnded(l.t.state);
  const act = done ? ui.action(SHARED_CALL.toggle, "重新打开", { args: { owner, row: `${l.grp}:${l.t.id}` } }) : ui.action(SHARED_CALL.toggle, "完成", { icon: "check", args: { owner, row: `${l.grp}:${l.t.id}` } });
  return { id: `${l.grp}:${l.t.id}`, title: l.t.title, value: STATE_TEXT[l.t.state], ...(done ? { dim: true } : {}), ...(write ? { pin: true, actions: [act] } : {}) };
}

/** 别人共享给 uid 的分区: 按所有者与分区分组, 未完成在前; 没有共享时说清为什么空。 */
export function renderShared(svc: TodoSvc, uid: string, ctx: PluginContext): PluginView {
  const shares = ctx.shared(uid, TODO_SHARE_AREA);
  if (!shares.length) return ui.view([ui.empty("还没有人把待办分区共享给你"), ui.text("别人把待办分区共享给你, 你接受邀请后会出现在这里。", { tone: "muted", size: "s" })], { refresh: { data: true } });
  const byOwner = new Map<string, Line[]>();
  const nodes: ViewNode[] = shares.map((s) => {
    if (!byOwner.has(s.owner)) byOwner.set(s.owner, svc.todos.all(s.owner).map(({ grp, item }) => ({ grp, t: item })));
    const lines = byOwner.get(s.owner)!.filter((l) => todoAreaOf(l.t) === s.rid).sort((a, b) => Number(todoEnded(a.t.state)) - Number(todoEnded(b.t.state)));
    const open = lines.filter((l) => !todoEnded(l.t.state)).length;
    const rows = lines.slice(0, MAX_VIEW_LIST).map((l) => rowOf(s.owner, l, s.role === "write"));
    return ui.group(`${nameOf(ctx, s.owner)} · ${s.rid}`, [ui.list(rows, "这个分区还没有待办")], { icon: "users", badge: ui.badge(ROLE_TEXT[s.role]), count: `${open} 项未完成` });
  });
  return ui.view(nodes, { refresh: { data: true } });
}

/** 勾完成 / 重新打开所有者那份里的一条: 旧行所在分区要共享给 uid 且可编辑; 写完推给所有者与全部成员。 */
export function actShared(svc: TodoSvc, uid: string, call: string, args: ViewArgs, ctx: PluginContext, now = Date.now()): ViewReply {
  if (call !== SHARED_CALL.toggle) throw bad(`不认识的动作: ${call}`);
  const owner = str(args.owner);
  const row = str(args.row);
  const cut = row.lastIndexOf(":");
  const line = cut > 0 ? svc.todos.all(owner).find((l) => l.grp === row.slice(0, cut) && l.item.id === row.slice(cut + 1)) : undefined;
  const role = line ? ctx.access(uid, TODO_SHARE_AREA, todoAreaOf(line.item), owner) : null;
  if (!line || !role || owner === uid) throw new ApiFail(403, CODE_FORBIDDEN, "这条待办没有共享给你");
  if (role === "read") throw new ApiFail(403, CODE_FORBIDDEN, "只读共享, 不能改");
  const reopen = todoEnded(line.item.state);
  const out = svc.todos.upsert(line.grp, [{ id: line.item.id, state: reopen ? "open" : "done" }], now, owner);
  if (typeof out === "string") throw bad(`没改成: ${out}`);
  if (out.rev) syncTodos(ctx.core(), line.grp, out.rev, owner);
  return { view: renderShared(svc, uid, ctx), toast: reopen ? `已重新打开${quote(line.item.title)}` : `已完成${quote(line.item.title)}` };
}
