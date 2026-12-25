import type { TodoItem } from "./plugin";
import { TODO_AREA_NONE, todoAreaOf } from "./plugin-todo";
import type { PluginView, ViewAction, ViewCell, ViewField, ViewNode, ViewScalar } from "./plugin-view";
import type { ViewFlowItem } from "./plugin-view-flow";
import { boardCountdown, boardFlowItems } from "./todo-board-view";
import { BoardIndex, TODO_BOARD_COLS, TODO_BOARD_TZ, TODO_PRESET_AREAS, boardEnded, boardOrder, type BoardRow } from "./todo-board-model";
import { ITEM_CALL, ITEM_DEFAULT_REMIND, ITEM_MAX_AFTER, ITEM_OFF, ITEM_REMINDS, itemDueText, newItemId, type TodoItemRef } from "./todo-item-model";
import { afterError } from "./todo-next";

// 待办详情与编辑 (#1310): 原来两端各写一份 (Web TodoSheet / TodoEdit, 安卓 TodoSheet.kt / TodoEdit.kt), 现在由待办插件出;
// 详情是 kv, 依赖流行与动作, 状态与优先级是自动提交的表单; 编辑是一个 form, 保存, 删除与改状态都回到插件的 act
export type ItemViewInput = { rows: BoardRow[]; ref: TodoItemRef; now: number; tz?: number; ro?: boolean };
export type ItemEditOpt = { sub?: string };

const GITHUB = "https://github.com/";
const CHAT_HREF = "#/chat/";
const MAX_TEXT = 500;
const STATES = TODO_BOARD_COLS.map((c) => ({ value: c.state, label: c.title }));
const PRIOS = [
  { value: "1", label: "P1 急" },
  { value: "2", label: "P2 普通" },
  { value: "3", label: "P3 以后" },
];
const EVERY = [
  { value: "day", label: "天" },
  { value: "week", label: "周" },
  { value: "month", label: "个月" },
  { value: "year", label: "年" },
];
const DAY_MIN = 1440;
const HOUR_MIN = 60;

const act = (call: string, label: string, more: Partial<ViewAction> = {}): ViewAction => ({ call, label, ...more });
const cut = (s: string) => (s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT - 1)}…` : s);
export const itemKey = (ref: Pick<TodoItemRef, "channel" | "id">) => `${ref.channel}:${ref.id}`;

/** "到点提醒" / "提前 15 分钟" / "提前 2 小时" / "提前 1 天"。 */
export function remindText(min: number): string {
  if (min === 0) return "到点提醒";
  if (min % DAY_MIN === 0) return `提前 ${min / DAY_MIN} 天`;
  if (min % HOUR_MIN === 0) return `提前 ${min / HOUR_MIN} 小时`;
  return `提前 ${min} 分钟`;
}

const everyText = (t: TodoItem) => {
  const u = EVERY.find((e) => e.value === t.every?.unit)?.label;
  if (!t.every || !u) return null;
  return t.every.n === 1 ? `每${u.replace("个", "")}` : `每 ${t.every.n} ${u}`;
};

function cellsOf(r: BoardRow, now: number, tz: number): ViewCell[] {
  const t = r.t;
  const done = boardEnded(t);
  const out: ViewCell[] = [{ label: "分区", value: todoAreaOf(t) }];
  if (t.due !== undefined) {
    const [left, tone] = boardCountdown(t.due, now);
    out.push({ label: "截止", value: `${itemDueText(t.due, tz)}${done ? "" : ` · ${left}`}`, ...(tone && !done ? { tone } : {}) });
  }
  if (t.remind !== undefined) out.push({ label: "提醒", value: `${remindText(t.remind)}${t.alarm ? " · 手机响铃" : ""}` });
  const every = everyText(t);
  if (every) out.push({ label: "周期", value: `${every}${t.runs ? ` · 已完成 ${t.runs} 次` : ""}` });
  out.push({ label: "创建", time: { at: t.created, fmt: "datetime" } });
  if (t.doneAt && done) out.push({ label: "完成", time: { at: t.doneAt, fmt: "datetime" } });
  if (t.repo) out.push({ label: "关联", value: `${t.repo}${t.issue ? `#${t.issue}` : ""}${t.gh ? ` · ${t.gh.state === "closed" ? "已关闭" : "开放中"}${t.gh.comments ? ` · ${t.gh.comments} 条评论` : ""}` : ""}` });
  if (t.lead || t.who) out.push({ label: "派活", value: [t.lead, t.who && `${t.who} 在做`].filter(Boolean).join(" · ") });
  return out;
}

function linksOf(r: BoardRow): ViewNode[] {
  const t = r.t;
  const out: ViewNode[] = [];
  if (t.repo) out.push({ t: "link", label: t.issue ? `在 GitHub 打开 #${t.issue}` : "在 GitHub 打开仓库", url: `${GITHUB}${t.repo}${t.issue ? `/issues/${t.issue}` : ""}` });
  if (t.link) out.push({ t: "link", label: "关联地址", url: t.link });
  if (t.src) out.push({ t: "link", label: "跳到来源消息", url: `${CHAT_HREF}${encodeURIComponent(r.grp)}/${t.src}` });
  return out;
}

function flowOf(rows: BoardRow[], pick: BoardRow[], title: string, now: number, ro: boolean, empty?: string, count?: string): ViewNode[] {
  if (!pick.length && !empty) return [];
  const items: ViewFlowItem[] = boardFlowItems(rows, pick, now);
  return [{ t: "flow", title, items, ...(count ? { count } : {}), ...(empty ? { empty } : {}), ...(ro ? {} : { check: act(ITEM_CALL.check, "完成") }), open: act(ITEM_CALL.open, "打开") }];
}

/** 详情: 标题段 (状态与优先级, 说明, 属性, 链接), 前置 / 解锁 / 上级 / 子项, 底部动作; 只读共享不给改。 */
function detail(inp: ItemViewInput, r: BoardRow): PluginView {
  const { rows, now } = inp;
  const tz = inp.tz ?? TODO_BOARD_TZ;
  const ro = inp.ro === true;
  const t = r.t;
  const idx = new BoardIndex(rows);
  const same = rows.filter((x) => x.grp === r.grp);
  const pre = (t.after ?? []).flatMap((id) => same.filter((x) => x.t.id === id));
  const post = same.filter((x) => x.t.after?.includes(t.id));
  const parent = idx.parentOf(r);
  const kids = rows.filter((x) => idx.parentOf(x)?.key === r.key).sort(boardOrder);
  const [d, n] = idx.progress(r);
  const head: ViewNode[] = [];
  if (!ro) {
    const st = boardEnded(t) ? "done" : t.state;
    head.push({ t: "form", id: `st-${st}-${t.prio}`, fields: [{ name: "state", label: "状态", type: "select", value: st, options: STATES }, { name: "prio", label: "优先级", type: "select", value: String(t.prio), options: PRIOS }], actions: [act(ITEM_CALL.set, "改")], auto: true });
  }
  if (t.note) head.push({ t: "text", text: cut(t.note) });
  head.push({ t: "kv", items: cellsOf(r, now, tz) }, ...linksOf(r));
  const hints = [t.issue ? "issue 关闭后自动完成, 有评论自动变进行中; 这里手动改不会动 GitHub。" : "", t.every ? "周期待办: 勾完成后自动排到下一期, 截止时间往后推。" : ""].filter(Boolean);
  if (hints.length) head.push({ t: "text", text: hints.join(" "), tone: "muted", size: "s" });
  const summary = [ro ? "只读共享" : "", t.star ? "重点" : "", boardEnded(t) ? (t.state === "dropped" ? "已放弃" : "已完成") : ""].filter(Boolean).join(" · ");
  const acts: ViewAction[] = ro
    ? []
    : [
        act(ITEM_CALL.edit, "编辑", { tone: "primary", icon: "pencil" }),
        act(ITEM_CALL.sub, "加子项", { icon: "plus" }),
        act(ITEM_CALL.star, t.star ? "取消重点" : "标为重点", { icon: "star" }),
        ...(t.prevDue !== undefined ? [act(ITEM_CALL.undo, `撤销上次完成, 截止退回 ${itemDueText(t.prevDue, tz)}`)] : []),
        act(ITEM_CALL.remove, "删除", { tone: "danger", icon: "trash-2", confirm: `删除这条待办?${kids.length ? " 子项不会一起删, 会升为独立待办。" : ""}` }),
      ];
  return {
    v: 1,
    nodes: [
      { t: "section", title: cut(t.title), ...(summary ? { summary } : {}), nodes: head },
      ...flowOf(rows, pre, "前置", now, ro),
      ...flowOf(rows, post, "解锁", now, ro),
      ...flowOf(rows, parent ? [parent] : [], "上级", now, ro),
      ...flowOf(rows, kids, "子项", now, ro, "还没有子项", kids.length ? `${d}/${n}` : undefined),
      ...(acts.length ? [{ t: "actions" as const, items: acts }] : []),
    ],
    refresh: { data: true },
  };
}

/** 前置的候选: 同群, 不是自己, 没结束且不成环; 已选的总在前面好取消。 */
function afterChoices(same: BoardRow[], id: string, after: readonly string[]): BoardRow[] {
  const items = same.map((x) => x.t);
  const ok = (x: BoardRow) => x.t.id !== id && (after.includes(x.t.id) || (!boardEnded(x.t) && afterError(items, id, [x.t.id]) === null));
  const list = same.filter(ok).sort(boardOrder);
  return [...list.filter((x) => after.includes(x.t.id)), ...list.filter((x) => !after.includes(x.t.id))].slice(0, ITEM_MAX_AFTER);
}

/**
 * 编辑或新建: 一个表单 (标题, 说明, 状态, 优先级, 分区, 截止, 提醒, 响铃, 周期, 重点, 前置); 截止没有日期件, 用文字写 (今晚 / 明早 / 下周一 / 日期时间)。
 * old 为空是新建; opt.sub 是从详情里加子项 (父项 id), 新 id 随保存动作带回; 不带刷新, 数据变了也不冲掉正在填的。
 */
export function todoEditView(inp: ItemViewInput, old: TodoItem | null, opt: ItemEditOpt = {}): PluginView {
  const tz = inp.tz ?? TODO_BOARD_TZ;
  const { ref, rows } = inp;
  const id = opt.sub ? newItemId(inp.now) : ref.id;
  const parentId = opt.sub ?? (old ? old.parent : ref.parent);
  const same = rows.filter((x) => x.grp === ref.channel);
  const parent = parentId ? same.find((x) => x.t.id === parentId) : undefined;
  const t: Partial<TodoItem> = old ?? { state: "open", prio: 2, ...(ref.area ? { area: ref.area } : {}), ...(opt.sub && parent?.t.area ? { area: parent.t.area } : {}) };
  const after = t.after ?? [];
  const areas = [...new Set([...TODO_PRESET_AREAS, ...rows.flatMap((x) => (x.t.area ? [x.t.area] : [])), ...(t.area ? [t.area] : [])])];
  const choices = afterChoices(same, id, after);
  const fields: ViewField[] = [
    { name: "title", label: "标题", type: "text", value: t.title ?? "", placeholder: "要做什么" },
    { name: "note", label: "说明", type: "textarea", value: t.note ?? "", placeholder: "可选" },
    { name: "state", label: "状态", type: "select", value: t.state && boardEnded(t as TodoItem) ? "done" : (t.state ?? "open"), options: STATES },
    { name: "prio", label: "优先级", type: "select", value: String(t.prio ?? 2), options: PRIOS },
    { name: "area", label: "分区", type: "select", value: t.area ?? TODO_AREA_NONE, options: [{ value: TODO_AREA_NONE, label: "不分区" }, ...areas.filter((a) => a !== TODO_AREA_NONE).map((a) => ({ value: a, label: a }))] },
    { name: "areaNew", label: "自定义分区", type: "text", value: "", placeholder: "填了就用它, 如 家里 / 健身" },
    { name: "due", label: "截止", type: "text", value: t.due !== undefined ? itemDueText(t.due, tz) : "", placeholder: "今晚 / 明早 / 下周一 / 2026-12-31 18:00", hint: "留空不设截止; 不写时间是 18:00" },
    { name: "remind", label: "提醒", type: "select", value: t.remind !== undefined ? String(t.remind) : t.due === undefined ? String(ITEM_DEFAULT_REMIND) : ITEM_OFF, options: [{ value: ITEM_OFF, label: "不提醒" }, ...ITEM_REMINDS.map((m) => ({ value: String(m), label: remindText(m).replace("提醒", "") }))], hint: "要先有截止; 到点在群里发一条提醒" },
    { name: "alarm", label: "手机响铃 (安卓上按闹钟响)", type: "switch", value: t.alarm === true },
    { name: "every", label: "周期", type: "select", value: t.every?.unit ?? ITEM_OFF, options: [{ value: ITEM_OFF, label: "不重复" }, ...EVERY.map((e) => ({ value: e.value, label: `按${e.label.replace("个", "")}` }))], hint: "要先有截止; 完成后自动排到下一期" },
    { name: "everyN", label: "每几个周期", type: "number", value: t.every?.n ?? 1, min: 1, max: 365 },
    { name: "star", label: "重点 (上总览)", type: "switch", value: t.star === true },
    ...choices.map((x, i): ViewField => ({ name: `a${i}`, label: `前置: ${cut(x.t.title)}`, type: "switch", value: after.includes(x.t.id), ...(i === 0 ? { hint: "这些做完才轮到它, 之前它不进 接下来" } : {}) })),
  ];
  const args: Record<string, ViewScalar> = Object.fromEntries(choices.map((x, i) => [`a_${i}`, x.t.id]));
  if (opt.sub) Object.assign(args, { parent: opt.sub, nid: id });
  const fresh = !old;
  const title = opt.sub ? "新建子项" : fresh ? "新建待办" : "编辑待办";
  const actions = [act(ITEM_CALL.save, fresh ? "新建" : "保存", { tone: "primary", args }), ...(opt.sub || !fresh ? [act(ITEM_CALL.cancel, "取消")] : [])];
  return { v: 1, nodes: [{ t: "section", title, ...(parent ? { summary: `在「${cut(parent.t.title)}」下面` } : {}), nodes: [{ t: "form", id: `edit-${id.replace(/[^\w.-]/g, "_")}`.slice(0, 64), fields, actions }] }] };
}

/** 位置上的界面: 有这条就是详情; 新建位置还没有这条时是新建表单; 都不是写一句已不在。 */
export function todoItemView(inp: ItemViewInput): PluginView {
  const r = inp.rows.find((x) => x.key === itemKey(inp.ref));
  if (r) return detail(inp, r);
  if (inp.ref.fresh && !inp.ro) return todoEditView(inp, null);
  return { v: 1, nodes: [{ t: "empty", text: "这条待办已经不在了 (可能被删了), 关掉看看。" }], refresh: { data: true } };
}
