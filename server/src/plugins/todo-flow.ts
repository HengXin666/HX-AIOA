import { MAX_VIEW_LIST, MAX_VIEW_TABS, TODO_AREA_NONE, TODO_PLUGIN, flowCycle, newItemId, todoHomeGroup, todoItemHref, todoPageHref, pluginChannel, todoAreaOf, todoEnded, todoFlow, type PluginView, type TodoFlow, type TodoItem, type ViewFlowItem, type ViewFlowState, type ViewNode, type ViewReply, type ViewTone } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST } from "../constants";
import { ApiFail } from "../http";
import { syncTodos } from "./api-todos";
import type { PluginContext, ViewArgs } from "./sdk/types";
import { ui } from "./sdk/view";
import { NEXT_GROUPS, dayTitle, dueText, dueTone, nextGroup } from "./todo-flow-text";
import { ledgerGo, withLedgerRows } from "./todo-ledger";
import type { TodoSvc } from "./todo-svc";

// 点子待办的依赖流界面 (#1104), 照 NextTodo: "接下来" 只列现在能做的, 每个分区一页 列表 (左侧轨道) | 关系图;
// 完成, 连线, 删线都回到 act, 回包带新界面, 解锁的后续当场出现。数据就是待办的 after, 不另存。
export const CALL = { done: "done", link: "link", unlink: "unlink", add: "add", open: "open", fresh: "new" } as const;
const NEXT_TAB = "next";
const DONE_PEEK = 20;
const ADD_FORM = "add";
const ADD_FIELD = "title";

/** 一条待办在界面里的样子: key 是 群:id (跨群唯一), after 换成 key。 */
type Row = { key: string; grp: string; t: TodoItem; area: string; f: TodoFlow };

function rowsOf(svc: TodoSvc, uid: string): Row[] {
  const byGrp = new Map<string, TodoItem[]>();
  for (const { grp, item } of withLedgerRows(svc, uid, svc.todos.all(uid))) byGrp.set(grp, [...(byGrp.get(grp) ?? []), item]);
  return [...byGrp].flatMap(([grp, items]) => {
    const flow = todoFlow(items);
    return items.map((t) => ({ key: `${grp}:${t.id}`, grp, t, area: todoAreaOf(t), f: flow.get(t.id)! }));
  });
}

const STATE: Record<TodoFlow["status"], ViewFlowState> = { next: "next", blocked: "wait", hold: "hold", verify: "wait", done: "done" };
const stateOf = (r: Row): ViewFlowState => (r.t.state === "dropped" ? "drop" : STATE[r.f.status]);
/** 做完它马上能开始的后续: 只在等它的那几项。 */
const unlocksOf = (r: Row, by: Map<string, Row>) => r.f.unlocks.filter((u) => by.get(`${r.grp}:${u}`)?.f.waiting.length === 1).length;
const quote = (s: string) => `\u2018${s}\u2019`;
// 可做的勾选圈按优先级上色 (#1160, 同 NextTodo 事项行的彩色圈): 急红, 普通橙, 以后用默认的可做绿
const RING: Partial<Record<TodoItem["prio"], ViewTone>> = { 1: "danger", 2: "warning" };

function waitText(r: Row, by: Map<string, Row>): string {
  if (r.f.waiting.length !== 1) return `等 ${r.f.waiting.length} 项`;
  return `等${quote(by.get(`${r.grp}:${r.f.waiting[0]}`)?.t.title ?? r.f.waiting[0]!)}`;
}

function itemOf(r: Row, by: Map<string, Row>, now: number, o: { path?: boolean; place?: string } = {}): ViewFlowItem {
  const state = stateOf(r);
  const meta = [o.path ? r.area : "", r.t.due ? dueText(r.t.due, now) : "", state === "wait" ? (r.f.status === "verify" ? "待验收" : waitText(r, by)) : ""].filter(Boolean).join(" · ");
  const unlocks = state === "next" ? unlocksOf(r, by) : 0;
  const after = (r.t.after ?? []).map((a) => `${r.grp}:${a}`).filter((k) => by.has(k));
  const tone = r.t.due && !todoEnded(r.t.state) ? dueTone(r.t.due, now) : undefined;
  const ring = state === "next" ? RING[r.t.prio] : undefined;
  return { id: r.key, title: r.t.title, state, ...(after.length ? { after } : {}), ...(meta ? { meta } : {}), ...(tone ? { tone } : {}), ...(unlocks ? { unlocks } : {}), ...(o.place ? { place: o.place } : {}), ...(ring ? { ring } : {}) };
}

const urgency = (r: Row) => [r.t.state === "doing" ? 0 : 1, r.t.star ? 0 : 1, r.t.due ?? Number.MAX_SAFE_INTEGER, r.t.prio, r.t.created];
function byUrgency(a: Row, b: Row): number {
  const x = urgency(a);
  const y = urgency(b);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}

/** 文件夹里的顺序 (NextTodo "排序"): 后续紧跟在前置后面, 一串排完再排下一项; 起点按急迫排。 */
export function chainOrder(rows: Row[]): Row[] {
  const keys = new Set(rows.map((r) => r.key));
  const pre = new Map(rows.map((r) => [r.key, (r.t.after ?? []).map((a) => `${r.grp}:${a}`).filter((k) => keys.has(k))]));
  const post = new Map<string, Row[]>();
  for (const r of rows) for (const p of pre.get(r.key)!) post.set(p, [...(post.get(p) ?? []), r]);
  const out: Row[] = [];
  const placed = new Set<string>();
  const visit = (r: Row) => {
    if (placed.has(r.key) || pre.get(r.key)!.some((p) => !placed.has(p))) return;
    placed.add(r.key);
    out.push(r);
    for (const n of [...(post.get(r.key) ?? [])].sort(byUrgency)) visit(n);
  };
  [...rows].sort(byUrgency).forEach(visit);
  // 前置成环的旧数据 (理论上写入时拦了) 也照样列出来
  for (const r of rows) if (!placed.has(r.key)) out.push(r);
  return out;
}

// NextTodo 的快速添加栏 (#1160): 页底一个胶囊输入框, 回车就加, 不画标签与按钮
const addForm = (placeholder: string, area?: string): ViewNode => ({
  ...ui.form(ADD_FORM, [{ name: ADD_FIELD, label: "添加事项", type: "text", placeholder }], [ui.action(CALL.add, "添加", { icon: "plus", ...(area ? { args: { area } } : {}) })]),
  quick: true,
});
// 点行打开详情: 待办页的宿主接管, 打开现有的待办详情 (改优先级, 分区, 截止); 没接管的端回到 act, 只回一句提示
const openAct = ui.action(CALL.open, "打开");
const flowActs = { check: ui.action(CALL.done, "完成"), open: openAct, link: ui.action(CALL.link, "连线", { icon: "link" }), unlink: ui.action(CALL.unlink, "删除依赖", { confirm: "删除这条依赖? 后续不再等它。", tone: "danger" }) };

function nextTab(rows: Row[], by: Map<string, Row>, now: number): ViewNode[] {
  const can = rows.filter((r) => r.f.status === "next").sort(byUrgency);
  const groups = NEXT_GROUPS.map((g) => ({ g, rs: can.filter((r) => nextGroup(r.t.due, now) === g) })).filter((x) => x.rs.length);
  const body: ViewNode[] = groups.map(({ g, rs }) =>
    ui.flow(rs.slice(0, MAX_VIEW_LIST).map((r) => itemOf(r, by, now, { path: true })), { title: g, count: `${rs.length} 项`, check: flowActs.check, open: openAct }),
  );
  return [ui.text(`${dayTitle(now)}, ${can.length} 项可做`, { tone: "muted" }), ...(body.length ? body : [ui.empty(rows.length ? "现在没有能做的, 都在等前置或已完成" : "此处显示当前可做的事项: 在下面添加第一项")]), addForm("添加事项")];
}

function areaTab(area: string, rows: Row[], by: Map<string, Row>, now: number): ViewNode[] {
  const own = rows.filter((r) => r.area === area);
  const open = chainOrder(own.filter((r) => !todoEnded(r.t.state))).slice(0, MAX_VIEW_LIST);
  const inside = new Set(open.map((r) => r.key));
  // 依赖连到别的分区的事项: 关系图里虚线框画出来, 标所在分区
  const edge = new Set(open.flatMap((r) => [...r.f.waiting.map((w) => `${r.grp}:${w}`), ...r.f.unlocks.map((u) => `${r.grp}:${u}`)]));
  const outside = [...edge].filter((k) => !inside.has(k)).flatMap((k) => (by.get(k) ? [by.get(k)!] : []));
  const items = [...open.map((r) => itemOf(r, by, now)), ...outside.slice(0, MAX_VIEW_LIST - open.length).map((r) => itemOf(r, by, now, { place: r.area }))];
  const can = open.filter((r) => r.f.status === "next").length;
  const done = own.filter((r) => todoEnded(r.t.state)).sort((a, b) => (b.t.doneAt ?? b.t.updated) - (a.t.doneAt ?? a.t.updated));
  const doneNode = done.length ? [ui.section(`已完成 ${done.length} 项`, [ui.flow(done.slice(0, DONE_PEEK).map((r) => itemOf(r, by, now)), { check: ui.action(CALL.done, "重新打开"), open: openAct })], { fold: true })] : [];
  return [ui.flow(items, { title: "事项", count: `${can} 项可做`, graph: true, ...flowActs, empty: "这个分区还没有待办" }), ...doneNode, addForm(`添加到${quote(area)}`, area)];
}

/** 整页: 接下来 + 待办最多的几个分区 (页内标签页最多 8 页)。 */
export function renderFlow(svc: TodoSvc, uid: string, now = Date.now()): PluginView {
  const rows = rowsOf(svc, uid);
  const by = new Map(rows.map((r) => [r.key, r]));
  const count = new Map<string, number>();
  for (const r of rows) if (!todoEnded(r.t.state)) count.set(r.area, (count.get(r.area) ?? 0) + 1);
  const areas = [...count].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, MAX_VIEW_TABS - 1);
  const tabs = [ui.tab(NEXT_TAB, "全部", nextTab(rows, by, now)), ...areas.map(([a, n], i) => ui.tab(`area${i}`, a, areaTab(a, rows, by, now), String(n)))];
  // 顶上 新建 (完整编辑) 与 看板 (#1311, 原来两端宿主手写这一行): 新建回一个详情页地址, 看板是站内链接
  const head: ViewNode[] = [ui.actions([ui.action(CALL.fresh, "新建", { icon: "plus" })]), { t: "link", label: "打开看板", url: todoPageHref() }];
  return ui.view([...head, ui.tabs(tabs)], { refresh: { data: true } });
}

const bad = (msg: string) => new ApiFail(400, CODE_BAD_REQUEST, msg);
const arg = (a: ViewArgs, k: string) => (typeof a[k] === "string" && a[k] ? (a[k] as string) : null);

function write(svc: TodoSvc, uid: string, ctx: PluginContext, grp: string, inputs: Parameters<TodoSvc["todos"]["upsert"]>[1]): void {
  const out = svc.todos.upsert(grp, inputs, Date.now(), uid);
  if (typeof out === "string") throw bad(out);
  if (out.rev) syncTodos(ctx.core(), grp, out.rev, uid);
}

/** 完成 / 重新打开, 连线, 删线, 快速添加; 回包带新界面与一句提示 (解锁了谁)。 */
export function actFlow(svc: TodoSvc, uid: string, call: string, args: ViewArgs, ctx: PluginContext, now = Date.now()): ViewReply {
  const rows = rowsOf(svc, uid);
  const by = new Map(rows.map((r) => [r.key, r]));
  const need = (k: string) => {
    const r = by.get(arg(args, k) ?? "");
    if (!r) throw bad("这条待办已经不在了, 刷新看看");
    return r;
  };
  let toast: string;
  if (call === CALL.done) {
    const r = need("id");
    const reopen = todoEnded(r.t.state);
    const freed = reopen ? [] : r.f.unlocks.map((u) => by.get(`${r.grp}:${u}`)!).filter((u) => u.f.waiting.length === 1 && u.t.state !== "hold");
    write(svc, uid, ctx, r.grp, [{ id: r.t.id, state: reopen ? "open" : "done" }]);
    toast = reopen ? `已重新打开${quote(r.t.title)}` : `已完成${quote(r.t.title)}${freed.length ? `, 解锁${freed.map((u) => quote(u.t.title)).join(", ")}` : ""}`;
  } else if (call === CALL.link || call === CALL.unlink) {
    const from = need("from");
    const to = need("to");
    if (from.grp !== to.grp) throw bad("只能连同一个群里的待办");
    const after = to.t.after ?? [];
    if (call === CALL.link) {
      const group = rows.filter((r) => r.grp === to.grp).map((r) => ({ id: r.t.id, after: r.t.after }));
      const ring = flowCycle(group, from.t.id, to.t.id);
      if (ring) throw bad(`会连成环: ${[...ring, ring[0]!].map((id) => by.get(`${to.grp}:${id}`)?.t.title ?? id).join(" → ")}`);
      if (after.includes(from.t.id)) return { toast: "已经连着了" };
      write(svc, uid, ctx, to.grp, [{ id: to.t.id, after: [...after, from.t.id] }]);
      toast = `${quote(to.t.title)}现在等${quote(from.t.title)}`;
    } else {
      write(svc, uid, ctx, to.grp, [{ id: to.t.id, after: after.filter((a) => a !== from.t.id) }]);
      toast = `已删除依赖: ${quote(from.t.title)} → ${quote(to.t.title)}`;
    }
  } else if (call === CALL.add) {
    const title = (arg(args, ADD_FIELD) ?? "").trim();
    if (!title) throw bad("先写上要做的事");
    const area = arg(args, "area");
    const keep = area && area !== TODO_AREA_NONE;
    write(svc, uid, ctx, pluginChannel(TODO_PLUGIN), [{ id: `m-${Date.now().toString(36)}`, title, ...(keep ? { area } : {}) }]);
    toast = `已添加${quote(title)}`;
  } else if (call === CALL.open) {
    const r = need("id");
    return ledgerGo(r.grp, r.t) ?? { go: todoItemHref({ channel: r.grp, id: r.t.id }) };
  } else if (call === CALL.fresh) {
    return { go: todoItemHref({ channel: todoHomeGroup(rows), id: newItemId(now), fresh: true }) };
  } else throw bad(`不认识的动作: ${call}`);
  return { view: renderFlow(svc, uid, now), toast };
}
