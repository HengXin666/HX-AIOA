import { LEDGER_RO, isLedgerTodo, BOARD_CALL, TODO_BOARD_COLS, TODO_PLUGIN, TODO_SHARE_AREA, boardApply, boardEnded, boardStateOf, boardTarget, todoAreaOf, todoBoardView, type BoardRow, type BoardSource, type PluginView, type TodoBoardState, type TodoState, type ViewReply, todoItemHref } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN } from "../constants";
import { ApiFail } from "../http";
import { syncTodos } from "./api-todos";
import type { PluginContext, ViewArgs, ViewAt } from "./sdk/types";
import { ledgerGo, withLedgerRows } from "./todo-ledger";
import type { TodoSvc } from "./todo-svc";

// 待办看板 (#1309): 看法与筛选的算法在协议 todo-board-model.ts, 这里取数据, 存视图状态, 接动作;
// 视图状态按 (账号, 位置) 存在插件 DO 的存储里, 数据变了重取 (refresh.data) 也停在原来的看法与筛选
const STATE_KEY = "todo.board.v1";
const CHAT_PREFIX = "chat/";
const ROLE_RO = "read";
export const REVIEW_NOT_CHECK = "评审件要在详情里点头或驳回, 勾选和移列不算评审";

const bad = (msg: string) => new ApiFail(400, CODE_BAD_REQUEST, msg);
const quote = (s: string) => `\u2018${s}\u2019`;
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** 位置: app.page 的 ctx.path 写 chat/<群> 是群里的待办页, 其余是全部群。 */
export const boardChannel = (at?: ViewAt): string | undefined => {
  const p = at?.ctx.path ?? "";
  return p.startsWith(CHAT_PREFIX) && p.length > CHAT_PREFIX.length ? p.slice(CHAT_PREFIX.length) : undefined;
};
const keyOf = (uid: string, channel?: string) => `${STATE_KEY}:${uid}:${channel ?? ""}`;

async function loadState(ctx: PluginContext, uid: string, channel?: string): Promise<TodoBoardState> {
  return boardStateOf(await ctx.storage.get(keyOf(uid, channel)));
}

type Source = { rows: BoardRow[]; owner: string; ro: boolean; sources: BoardSource[]; shared: Record<string, number> };

const nameOf = (ctx: PluginContext, uid: string) => {
  const u = ctx.core().users.get(uid);
  return u ? u.display || u.name : uid;
};
export const rowsOf = (svc: TodoSvc, acct: string): BoardRow[] => withLedgerRows(svc, acct, svc.todos.all(acct)).map(({ grp, item }) => ({ key: `${grp}:${item.id}`, grp, t: item }));

/** 看哪份: 自己的, 或共享给我的某个所有者 (只读共享分区里的行); 群里只看自己的。 */
function sourceOf(svc: TodoSvc, uid: string, ctx: PluginContext, st: TodoBoardState, channel?: string): Source {
  const shares = channel ? [] : ctx.shared(uid, TODO_SHARE_AREA);
  const owners = [...new Set(shares.map((s) => s.owner))];
  const sources = owners.map((o) => ({ owner: o, label: `共享自 ${nameOf(ctx, o)}: ${shares.filter((s) => s.owner === o).map((s) => `${s.rid}${s.role === ROLE_RO ? " (只读)" : ""}`).join(", ")}` }));
  if (st.src && owners.includes(st.src)) {
    const mine = shares.filter((s) => s.owner === st.src);
    const areas = new Set(mine.map((s) => s.rid));
    return { rows: rowsOf(svc, st.src).filter((r) => areas.has(todoAreaOf(r.t))), owner: st.src, ro: mine.every((s) => s.role === ROLE_RO), sources, shared: {} };
  }
  const shared: Record<string, number> = {};
  for (const s of ctx.core().shares.list()) if (s.owner === uid && s.plugin === TODO_PLUGIN && s.type === TODO_SHARE_AREA) shared[s.rid] = (shared[s.rid] ?? 0) + 1;
  return { rows: rowsOf(svc, uid), owner: uid, ro: false, sources, shared };
}

function draw(src: Source, st: TodoBoardState, now: number, channel?: string): PluginView {
  return todoBoardView({ rows: src.rows, st: { ...st, src: src.owner === st.src ? st.src : "" }, now, channel, sources: src.sources, ro: src.ro, shared: src.shared });
}

export async function renderBoard(svc: TodoSvc, uid: string, ctx: PluginContext, at?: ViewAt, now = Date.now()): Promise<PluginView> {
  const channel = boardChannel(at);
  const st = await loadState(ctx, uid, channel);
  return draw(sourceOf(svc, uid, ctx, st, channel), st, now, channel);
}

/** 写一条: 共享来的行要所在分区可编辑; 写完推给所有者与成员。 */
function write(svc: TodoSvc, uid: string, ctx: PluginContext, src: Source, r: BoardRow, input: { state: TodoState } | null): void {
  const role = src.owner === uid ? "owner" : ctx.access(uid, TODO_SHARE_AREA, todoAreaOf(r.t), src.owner);
  if (!role) throw new ApiFail(403, CODE_FORBIDDEN, "这条待办没有共享给你");
  if (role === ROLE_RO) throw new ApiFail(403, CODE_FORBIDDEN, "只读共享, 不能改");
  if (!input) {
    const rev = svc.todos.remove(r.grp, r.t.id, src.owner);
    if (rev) syncTodos(ctx.core(), r.grp, rev, src.owner);
    return;
  }
  const out = svc.todos.upsert(r.grp, [{ id: r.t.id, ...input }], Date.now(), src.owner);
  if (typeof out === "string") throw bad(`没改成: ${out}`);
  if (out.rev) syncTodos(ctx.core(), r.grp, out.rev, src.owner);
}

/** 切看法 / 范围 / 来源 / 筛选只改视图状态; 勾选, 移列, 清除改待办; 打开由宿主接管 (打开现有详情), 没接管的只回一句。 */
export async function actBoard(svc: TodoSvc, uid: string, call: string, args: ViewArgs, ctx: PluginContext, at?: ViewAt, now = Date.now()): Promise<ViewReply> {
  const channel = boardChannel(at);
  const st = await loadState(ctx, uid, channel);
  const next = boardApply(st, call, args);
  if (next) {
    await ctx.storage.put(keyOf(uid, channel), next);
    return { view: draw(sourceOf(svc, uid, ctx, next, channel), next, now, channel) };
  }
  const src = sourceOf(svc, uid, ctx, st, channel);
  const r = src.rows.find((x) => x.key === str(args.id));
  if (!r) throw bad("这条待办已经不在了, 刷新看看");
  let toast: string;
  if (call === BOARD_CALL.open) return ledgerGo(r.grp, r.t) ?? (r.t.review ? { go: todoItemHref({ channel: r.grp, id: r.t.id }) } : { toast: `${quote(r.t.title)}: 在待办详情里可以改状态, 优先级, 分区与截止` });
  if (isLedgerTodo(r.t.id)) throw bad(LEDGER_RO);
  if (r.t.review && call !== BOARD_CALL.wipe) throw bad(REVIEW_NOT_CHECK);
  if (call === BOARD_CALL.check) {
    const reopen = boardEnded(r.t);
    write(svc, uid, ctx, src, r, { state: reopen ? "open" : "done" });
    toast = reopen ? `已重新打开${quote(r.t.title)}` : `已完成${quote(r.t.title)}`;
  } else if (call === BOARD_CALL.move) {
    const to = boardTarget(args.to);
    if (!to) throw bad("没有这一列");
    if (to !== r.t.state) write(svc, uid, ctx, src, r, { state: to });
    toast = `已移到${quote(TODO_BOARD_COLS.find((c) => c.state === to)!.title)}`;
  } else if (call === BOARD_CALL.wipe) {
    if (!boardEnded(r.t)) throw bad("只能清除已完成的");
    write(svc, uid, ctx, src, r, null);
    toast = `已清除${quote(r.t.title)}`;
  } else throw bad(`不认识的动作: ${call}`);
  return { view: draw(sourceOf(svc, uid, ctx, st, channel), st, now, channel), toast };
}
