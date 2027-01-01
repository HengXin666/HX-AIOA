import type { PluginView, ViewAction, ViewBadge, ViewCell, ViewNode, ViewRow, ViewTab } from "./plugin-view";
import { MAX_VIEW_LIST, MAX_VIEW_TABS } from "./plugin-view";
import { pluginChannel, TODO_BOARD_PAGE, TODO_PLUGIN } from "./plugin-todo";
import { BoardIndex, boardArea, boardEnded, repoName, TODO_PRESET_AREAS, TODO_PRIO_LABEL, type BoardRow } from "./todo-board-model";
import { boardCountdown, boardTreeItems, type GroupName } from "./todo-board-view";
import { todoItemOf, todoItemPath, type TodoItemRef } from "./todo-item-model";
import { REVIEW_STATE_LABEL } from "./todo-review";

// 待办的精简列表 (space.panel, 存量的 todo 组件也按它显示), 重点卡 (overview.card) 与消息下挂的待办 (chat.message), #1311:
// 原来两端各手写一份 (TodoCompact, TodoFocus, TodoChips), 现在只在这里拼, 由待办插件下发; 两端只按通用节点画
export const TODO_LIST_CALL = { check: "check", open: "open" } as const;
export const TODO_LIST_LIMIT = 8;
// 与 overview.card 的 maxRows 一致
export const TODO_FOCUS_LIMIT = 5;
const DAY_MS = 86_400_000;
const ALL_TAB = "all";
const MAX_BADGES = 2;

const act = (call: string, label: string, icon?: string): ViewAction => ({ call, label, ...(icon ? { icon } : {}) });
const flowActs = { check: act(TODO_LIST_CALL.check, "完成"), open: act(TODO_LIST_CALL.open, "打开") };

/** 站内地址: 待办插件挂在 app.page 的那一项 (看板); path 给了是它的子页 (如详情 todo/<群>/<id>), 两端都按跳转目标 plugin 打开。 */
export const todoPageHref = (path = ""): string => `#/plugins/${TODO_PLUGIN}/${TODO_BOARD_PAGE}${path ? `/${path}` : ""}`;
/** 一条待办的详情页地址。 */
export const todoItemHref = (r: TodoItemRef): string => todoPageHref(todoItemPath(r));
/** 读回详情页地址; 不是的返回 null (两端认出来就地开详情抽屉, 不跳整页)。 */
export function todoItemOfHref(href: string): TodoItemRef | null {
  const head = `${todoPageHref()}/`;
  return href.startsWith(head) ? todoItemOf(href.slice(head.length)) : null;
}

/** 在 "全部" 里新建时放哪个群: 待办插件的群优先, 否则待办最多的群 (同两端原来的 homeGroup)。 */
export function todoHomeGroup(rows: readonly BoardRow[]): string {
  const home = pluginChannel(TODO_PLUGIN);
  if (rows.some((r) => r.grp === home)) return home;
  const count = new Map<string, number>();
  for (const r of rows) count.set(r.grp, (count.get(r.grp) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? home;
}

// 精简列表的顺序: 截止近的在前, 再按优先级, 新的在前
const listOrder = (a: BoardRow, b: BoardRow) => (a.t.due ?? Infinity) - (b.t.due ?? Infinity) || a.t.prio - b.t.prio || b.t.created - a.t.created;
const areaRank = (a: string) => (TODO_PRESET_AREAS.indexOf(a) < 0 ? TODO_PRESET_AREAS.length : TODO_PRESET_AREAS.indexOf(a));

function listFlow(rows: readonly BoardRow[], pick: BoardRow[], now: number, limit: number, group?: GroupName): ViewNode[] {
  const more = pick.length - limit;
  const flow: ViewNode = { t: "flow", items: boardTreeItems(rows, pick.slice(0, limit), now, group), ...flowActs, empty: "没有未完成的待办" };
  return more > 0 ? [flow, { t: "text", text: `还有 ${more} 条, 打开看板看全部`, tone: "muted", size: "s" }] : [flow];
}

/** 精简列表: 本账号全部群里没完成的, 截止近的在前, 不止一个分区时按分区分页 (页签计数用 1.13 的 count, 老端宿主并回 badge), 次行写群名; 底部 "打开看板 (N)" 进整页看板。 */
export function todoListView(rows: readonly BoardRow[], now: number, group?: GroupName, limit = TODO_LIST_LIMIT): PluginView {
  const live = rows.filter((r) => !boardEnded(r.t)).sort(listOrder);
  const areas = [...new Set(live.map((r) => boardArea(r.t)))].sort((a, b) => areaRank(a) - areaRank(b) || a.localeCompare(b)).slice(0, MAX_VIEW_TABS - 1);
  const tabs: ViewTab[] = [
    { id: ALL_TAB, title: "全部", nodes: listFlow(rows, live, now, limit, group) },
    ...areas.map((a, i): ViewTab => {
      const own = live.filter((r) => boardArea(r.t) === a);
      return { id: `a${i}`, title: a, count: String(own.length), nodes: listFlow(rows, own, now, limit, group) };
    }),
  ];
  const body: ViewNode[] = areas.length > 1 ? [{ t: "tabs", items: tabs }] : tabs[0]!.nodes;
  return { v: 1, nodes: [...body, { t: "link", label: `打开看板 (${live.length})`, url: todoPageHref() }], refresh: { data: true } };
}

// 评审件 (#2025) 等主人点头的排最前, 读过不消失
const waiting = (r: BoardRow) => r.t.review?.st === "pending";

/** 重点: 待我评审的评审件, 没完成的星标, 急, 24 小时内到期与已逾期; 截止近的在前, 再星标, 再优先级。 */
export function todoFocusRows(rows: readonly BoardRow[], now: number): BoardRow[] {
  return rows
    .filter((r) => !boardEnded(r.t) && (waiting(r) || r.t.star || r.t.prio === 1 || (r.t.due !== undefined && r.t.due - now < DAY_MS)))
    .sort((a, b) => Number(waiting(b)) - Number(waiting(a)) || (a.t.due ?? Infinity) - (b.t.due ?? Infinity) || Number(!a.t.star) - Number(!b.t.star) || a.t.prio - b.t.prio);
}

function focusRow(idx: BoardIndex, r: BoardRow, now: number): ViewRow {
  const t = r.t;
  const badges: ViewBadge[] = [
    ...(t.review ? [{ text: `${REVIEW_STATE_LABEL[t.review.st]} L${t.review.lv}`, tone: "warning" as const }] : []),
    ...(t.state === "doing" ? [{ text: "进行中", tone: "primary" as const, live: true }] : []),
    ...(t.star ? [{ text: "重点", tone: "warning" as const }] : []),
    ...(t.prio !== 2 ? [{ text: TODO_PRIO_LABEL[t.prio]!, tone: t.prio === 1 ? ("danger" as const) : ("muted" as const) }] : []),
  ].slice(0, MAX_BADGES);
  const up = idx.parentOf(r);
  const [d, n] = idx.progress(r);
  const facts: ViewCell[] = [
    ...(up ? [{ label: "上级", value: up.t.title }] : []),
    ...(t.repo ? [{ label: "仓库", value: `${repoName(t.repo)}${t.issue ? `#${t.issue}` : ""}` }] : []),
    ...(n > 0 ? [{ label: "子项", value: `${d}/${n}` }] : []),
    { label: "分区", value: boardArea(t) },
  ];
  const [left, tone] = t.due !== undefined ? boardCountdown(t.due, now) : ["", undefined];
  return { id: r.key, title: t.title, facts, ...(left ? { value: left } : {}), ...(tone ? { tone } : {}), ...(badges.length ? { badges } : {}), pin: true, actions: [t.review ? { ...flowActs.open, icon: "eye", args: { id: r.key } } : { ...flowActs.check, icon: "check", args: { id: r.key } }] };
}

/** 总览的重点待办卡: 至多 5 条, 每条常显 "完成"。 */
export function todoFocusView(rows: readonly BoardRow[], now: number): PluginView {
  const idx = new BoardIndex(rows);
  const focus = todoFocusRows(rows, now);
  return { v: 1, nodes: [{ t: "list", rows: focus.slice(0, TODO_FOCUS_LIMIT).map((r) => focusRow(idx, r, now)), empty: "没有重点待办" }], refresh: { data: true } };
}

/**
 * 群里每条消息生出来的待办 (src 指向消息 seq): 每条消息一段, anchor 是 seq, 宿主画在那条消息下面; 父项也来自这条消息时子项挂在它下面。
 * 一屏行数有上限, 先保最近的消息。
 */
export function todoChipsView(rows: readonly BoardRow[], channel: string, now: number): PluginView {
  const bySrc = new Map<number, BoardRow[]>();
  for (const r of rows) if (r.grp === channel && r.t.src) bySrc.set(r.t.src, [...(bySrc.get(r.t.src) ?? []), r]);
  let left = MAX_VIEW_LIST;
  const nodes: ViewNode[] = [];
  for (const [seq, hits] of [...bySrc].sort((a, b) => b[0] - a[0])) {
    if (hits.length > left) break;
    left -= hits.length;
    nodes.unshift({ t: "section", anchor: String(seq), nodes: [{ t: "flow", items: boardTreeItems(rows, hits, now), ...flowActs }] });
  }
  return { v: 1, nodes, refresh: { data: true } };
}
