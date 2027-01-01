import type { TodoState } from "./plugin";
import type { PluginView, ViewAction, ViewField, ViewNode, ViewTone } from "./plugin-view";
import type { ViewFlowItem, ViewFlowState } from "./plugin-view-flow";
import { MAX_KANBAN_CARDS, type ViewKanbanCard } from "./plugin-view-kanban";
import { MAX_SEGMENTS, type ViewSegmented } from "./plugin-view-v113";
import { nextOrder, todoFlow, type TodoFlow } from "./todo-next";
import {
  BOARD_CALL,
  BOARD_PART,
  BoardIndex,
  boardArea,
  boardChoices,
  boardColumnOf,
  boardEnded,
  boardFiltered,
  boardFlat,
  boardForest,
  boardKeep,
  boardOrder,
  boardSections,
  repoName,
  TODO_BOARD_AXES,
  TODO_BOARD_COLS,
  TODO_BOARD_PRIOS,
  TODO_BOARD_TZ,
  TODO_NO_REPO,
  TODO_PRIO_LABEL,
  type BoardNode,
  type BoardRow,
  type TodoBoardState,
} from "./todo-board-model";
import { REVIEW_AXIS, reviewBanner, reviewMeta, reviewQueueNodes } from "./todo-review-view";

// 待办看板 (#1309) 拼成插件界面: 顶上工具条分段切 范围 / 来源, 自动提交的表单切 看法, 折起的 筛选, 完成进度, 再按看法画
// 接下来与列表类看法是依赖流节点 (行首勾选圈, 点行打开), 看板 (按状态) 是 kanban 节点; 两端只按通用节点画
export type BoardSource = { owner: string; label: string };
export type BoardInput = {
  rows: BoardRow[];
  st: TodoBoardState;
  now: number;
  tz?: number;
  // 群里的看板: 范围 本群 / 全部
  channel?: string;
  // 共享给我的所有者 (只在不在群里时切)
  sources?: BoardSource[];
  // 当前来源只读: 不给勾选与移列
  ro?: boolean;
  // 分区已共享给几人 (分区看法的节标题后写出)
  shared?: Record<string, number>;
};

// 一屏最多列几条 (插件界面有节点与字节上限); 多的写一句, 用筛选缩小
export const BOARD_MAX_ITEMS = 300;
const MAX_FLOW = 200;
// 多选筛选一个表单至多几项 (动作参数至多 20 个, 一个留给 part)
const MAX_CHOICE = 19;
const MINE = "mine";
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const MIN_MS = 60_000;
const RING: Partial<Record<number, ViewTone>> = { 1: "danger", 2: "warning" };
const COL_TONE: Record<string, ViewTone> = { open: "muted", doing: "primary", hold: "warning", needs_verify: "default", done: "success" };
const EVERY: Record<string, string> = { day: "天", week: "周", month: "个月", year: "年" };
// 待验收 (#2422) 画成等待中: 负责人已停下, 等评审加 CI 或主人
const STATE: Record<TodoFlow["status"], ViewFlowState> = { next: "next", blocked: "wait", hold: "hold", verify: "wait", done: "done" };

const act = (call: string, label: string, args?: Record<string, string>): ViewAction => ({ call, label, ...(args ? { args } : {}) });

/** 倒计时: "还有 3 天" / "2 小时后到期" / "逾期 1 天"; 第二项: 逾期红, 24 小时内琥珀。 */
export function boardCountdown(due: number, now: number): [string, ViewTone | undefined] {
  const left = due - now;
  const abs = Math.abs(left);
  const span = abs >= DAY_MS ? `${Math.floor(abs / DAY_MS)} 天` : abs >= HOUR_MS ? `${Math.floor(abs / HOUR_MS)} 小时` : `${Math.max(1, Math.floor(abs / MIN_MS))} 分钟`;
  return [left < 0 ? `逾期 ${span}` : `还有 ${span}`, left < 0 ? "danger" : left < DAY_MS ? "warning" : undefined];
}

type Ctx = { idx: BoardIndex; flow: Map<string, TodoFlow>; now: number; left: number; cut: number };
// group: 群名 (精简列表跨群时写在次行末尾, 同原来两端的 showGroup)
type LineOpt = { area?: boolean; repo?: boolean; lead?: boolean; doing?: boolean; depth?: number; above?: BoardRow; group?: GroupName };
/** 群 -> 群名; 认不出返回 undefined (不写)。 */
export type GroupName = (grp: string) => string | undefined;

/** 先后依赖按群各算一遍, 键换成 群:id。 */
function flowOf(rows: readonly BoardRow[]): Map<string, TodoFlow> {
  const byGrp = new Map<string, BoardRow[]>();
  for (const r of rows) byGrp.set(r.grp, [...(byGrp.get(r.grp) ?? []), r]);
  const out = new Map<string, TodoFlow>();
  for (const [g, rs] of byGrp) for (const [id, f] of todoFlow(rs.map((r) => r.t))) out.set(`${g}:${id}`, { ...f, waiting: f.waiting.map((x) => `${g}:${x}`), unlocks: f.unlocks.map((x) => `${g}:${x}`) });
  return out;
}

function metaOf(c: Ctx, r: BoardRow, o: LineOpt): [string, ViewTone | undefined] {
  const t = r.t;
  const done = boardEnded(t);
  const parts: string[] = [];
  if (t.review) parts.push(reviewMeta(t.review));
  const up = o.above ?? (o.depth ? c.idx.parentOf(r) : undefined);
  if (up) parts.push(`↳ ${up.t.title}`);
  if (o.doing !== false && t.state === "doing" && !done) parts.push("进行中");
  if (t.star && !done) parts.push("重点");
  const f = c.flow.get(r.key);
  if (f?.waiting.length) parts.push(`等 ${c.idx.get(f.waiting[0]!)?.t.title ?? "前置"}${f.waiting.length > 1 ? ` +${f.waiting.length - 1}` : ""}`);
  let tone: ViewTone | undefined;
  if (t.due !== undefined && !done) {
    const [text, hot] = boardCountdown(t.due, c.now);
    parts.push(text);
    tone = hot;
  }
  if (t.every && EVERY[t.every.unit]) parts.push(t.every.n === 1 ? `每${EVERY[t.every.unit]!.replace("个", "")}` : `每 ${t.every.n} ${EVERY[t.every.unit]}`);
  if (o.lead !== false && t.lead) parts.push(t.lead);
  if (t.who) parts.push(t.who);
  if (o.repo !== false && t.repo) parts.push(`${repoName(t.repo)}${t.issue ? `#${t.issue}` : ""}${t.gh?.state === "closed" ? " 已关" : ""}`);
  const [d, n] = c.idx.progress(r);
  if (n > 0) parts.push(`${d}/${n}`);
  if (o.area) parts.push(boardArea(t));
  const g = o.group?.(r.grp);
  if (g) parts.push(g);
  return [parts.join(" · "), tone];
}

function itemOf(c: Ctx, r: BoardRow, o: LineOpt): ViewFlowItem {
  const [meta, tone] = metaOf(c, r, o);
  const f = c.flow.get(r.key);
  const state: ViewFlowState = r.t.state === "dropped" ? "drop" : f ? STATE[f.status] : "next";
  const ring = state === "next" ? RING[r.t.prio] : undefined;
  const unlocks = state === "next" ? (f?.unlocks.length ?? 0) : 0;
  return { id: r.key, title: r.t.title, state, ...(meta ? { meta } : {}), ...(tone ? { tone } : {}), ...(ring ? { ring } : {}), ...(unlocks ? { unlocks } : {}) };
}

/** 详情里的待办行 (前置, 后续, 上级, 子项, #1310): 与看板同一种依赖流行; rows 是全部待办 (认前置与进度)。 */
export function boardFlowItems(rows: readonly BoardRow[], pick: readonly BoardRow[], now: number): ViewFlowItem[] {
  const c: Ctx = { idx: new BoardIndex(rows), flow: flowOf(rows), now, left: MAX_FLOW, cut: 0 };
  return take(c, [...pick]).map((r) => itemOf(c, r, { area: true, lead: true }));
}

/** 平铺的父子树行 (#1311 精简列表, 消息下挂的待办): pick 里父子相连的挂在一起, 上级不在 pick 里时次行写上级; rows 是全部待办; group 给了次行写群名。 */
export function boardTreeItems(rows: readonly BoardRow[], pick: readonly BoardRow[], now: number, group?: GroupName): ViewFlowItem[] {
  const c: Ctx = { idx: new BoardIndex(rows), flow: flowOf(rows), now, left: MAX_FLOW, cut: 0 };
  return itemsOf(c, boardForest(pick, c.idx), { area: true, lead: true, ...(group ? { group } : {}) });
}

/** 拿走至多 n 条的额度, 超出的记进 cut。 */
function take<T>(c: Ctx, xs: T[], max = MAX_FLOW): T[] {
  const n = Math.max(0, Math.min(max, c.left, xs.length));
  c.left -= n;
  c.cut += xs.length - n;
  return xs.slice(0, n);
}

function flowNode(items: ViewFlowItem[], title: string | undefined, count: string | undefined, ro: boolean, check = act(BOARD_CALL.check, "完成")): ViewNode {
  return { t: "flow", items, ...(title ? { title } : {}), ...(count ? { count } : {}), ...(ro ? {} : { check }), open: act(BOARD_CALL.open, "打开") };
}

function nextBody(c: Ctx, rows: BoardRow[], ro: boolean, o: LineOpt): ViewNode[] {
  const keyed = rows.map((r) => ({ ...r.t, id: r.key, row: r }));
  const next = nextOrder(keyed, c.flow).map((x) => x.row);
  const status = (r: BoardRow) => c.flow.get(r.key)?.status;
  const blocked = rows.filter((r) => status(r) === "blocked").sort(boardOrder);
  const hold = rows.filter((r) => status(r) === "hold").sort(boardOrder);
  const verify = rows.filter((r) => status(r) === "verify").sort(boardOrder);
  const done = rows.filter((r) => boardEnded(r.t)).sort((a, b) => (b.t.doneAt ?? b.t.updated) - (a.t.doneAt ?? a.t.updated));
  const head: ViewNode = next.length
    ? flowNode(take(c, next).map((r) => itemOf(c, r, o)), "接下来", `${next.length} 条`, ro)
    : { t: "empty", text: blocked.length ? "现在没有能做的待办; 下面这些在等前置, 前置做完会挪上来。" : "现在没有能做的待办。", tone: "success" };
  const fold = (title: string, rs: BoardRow[]): ViewNode[] => (rs.length ? [{ t: "section", title: `${title} ${rs.length} 条`, fold: true, nodes: [flowNode(take(c, rs).map((r) => itemOf(c, r, o)), undefined, undefined, ro)] }] : []);
  return [head, ...fold("在等前置", blocked), ...fold("挂起", hold), ...fold("待验收", verify), ...fold("已完成", done)];
}

function kanbanBody(c: Ctx, rows: BoardRow[], ro: boolean, o: LineOpt): ViewNode {
  // 已完成与待验收 (#2422) 没有行时不出列
  const cols = TODO_BOARD_COLS.filter((col) => (col.state !== "done" && col.state !== "needs_verify") || rows.some((r) => boardColumnOf(r.t) === col.state)).map((col) => {
    const own = rows.filter((r) => boardColumnOf(r.t) === col.state);
    const flat = boardFlat(boardForest(own, c.idx));
    const cards: ViewKanbanCard[] = take(c, flat, MAX_KANBAN_CARDS).map(({ n, depth }) => {
      const [meta, tone] = metaOf(c, n.r, { ...o, doing: false, depth, above: n.above });
      const done = boardEnded(n.r.t);
      const ring = done ? undefined : RING[n.r.t.prio];
      return { id: n.r.key, title: n.r.t.title, ...(meta ? { meta } : {}), ...(tone ? { tone } : {}), ...(ring ? { ring } : {}), ...(done ? { done } : {}) };
    });
    return { id: col.state, title: col.title, count: `${flat.length} 条`, tone: COL_TONE[col.state]!, cards, empty: "没有" };
  });
  return { t: "kanban", columns: cols, ...(ro ? {} : { check: act(BOARD_CALL.check, "完成"), move: act(BOARD_CALL.move, "移到") }), open: act(BOARD_CALL.open, "打开") };
}

const itemsOf = (c: Ctx, nodes: BoardNode[], o: LineOpt) => take(c, boardFlat(nodes)).map(({ n, depth }) => itemOf(c, n.r, { ...o, depth, above: n.above }));

function listBody(c: Ctx, rows: BoardRow[], st: TodoBoardState, ro: boolean, o: LineOpt, shared: Record<string, number>, tz: number): ViewNode[] {
  return boardSections(rows, st.axis, c.idx, c.now, tz).map((s) => {
    const sub = st.axis === "area" && shared[s.key] ? `${s.sub} · 已共享给 ${shared[s.key]} 人` : s.sub;
    const line: LineOpt = { ...o, area: o.area && st.axis !== "due" && !s.lead && s.groups.length > 1, lead: !s.lead };
    const nodes = s.groups.map((g) => flowNode(itemsOf(c, g.nodes, line), g.title || undefined, s.groups.length > 1 ? `${g.nodes.length} 条` : undefined, ro, s.lead && g.key.endsWith("|done") ? act(BOARD_CALL.wipe, "清除") : undefined));
    return { t: "section", title: s.title, summary: sub, nodes };
  });
}

const srcItems = (sources: BoardSource[]) => [{ value: MINE, label: "我的" }, ...sources.map((s) => ({ value: s.owner, label: s.label }))];
const SRC_LABEL = "来源";

// 范围 / 来源用工具条上的分段 (1.13, #2438): 一键切, 不用先点开下拉; 来源多于分段上限时仍放进看法表单
function pickSeg(st: TodoBoardState, channel?: string, sources: BoardSource[] = []): ViewSegmented | undefined {
  const pick = act(BOARD_CALL.pick, "切换");
  if (channel) return { id: "scope", label: "范围", value: st.all ? "all" : "chat", items: [{ value: "chat", label: "本群" }, { value: "all", label: "全部" }], action: pick };
  if (!sources.length || sources.length >= MAX_SEGMENTS) return undefined;
  return { id: "src", label: SRC_LABEL, value: st.src || MINE, items: srcItems(sources), action: pick };
}

function pickNodes(st: TodoBoardState, channel?: string, sources: BoardSource[] = []): ViewNode[] {
  const seg = pickSeg(st, channel, sources);
  const fields: ViewField[] = [{ name: "axis", label: "看法", type: "select", value: st.axis, options: TODO_BOARD_AXES.map((a) => ({ value: a.id, label: a.label })) }];
  if (!channel && !seg && sources.length) fields.push({ name: "src", label: SRC_LABEL, type: "select", value: st.src || MINE, options: srcItems(sources) });
  const form: ViewNode = { t: "form", id: "board", fields, actions: [act(BOARD_CALL.pick, "切换")], auto: true };
  return seg ? [{ t: "toolbar", segmented: seg }, form] : [form];
}

function filterSummary(st: TodoBoardState): string {
  const f = st.f;
  const parts = [f.done ? "显示已完成" : "", f.star ? "只看重点" : "", f.issue ? "关联了 issue" : "", f.prios.length < TODO_BOARD_PRIOS.length ? f.prios.map((p) => TODO_PRIO_LABEL[p]).join(" ") || "不看任何优先级" : "", f.areas.join(" "), f.repos.map((r) => (r === TODO_NO_REPO ? r : repoName(r))).join(" ")];
  return parts.filter(Boolean).join(" · ") || "不限";
}

// 多选: 字段 <前缀><序号> 是开关, 动作参数 <前缀>_<序号> 是它对应的值
function choiceForm(id: string, prefix: string, title: string, all: string[], on: string[], label: (v: string) => string): ViewNode {
  const list = all.slice(0, MAX_CHOICE);
  const fields: ViewField[] = list.map((v, i) => ({ name: `${prefix}${i}`, label: label(v), type: "switch", value: on.includes(v) }));
  const args: Record<string, string> = { part: id, ...Object.fromEntries(list.map((v, i) => [`${prefix}_${i}`, v])) };
  return { t: "section", title, nodes: [{ t: "form", id, fields, actions: [act(BOARD_CALL.filter, "筛选", args)], auto: true }] };
}

function filterNode(st: TodoBoardState, rows: BoardRow[]): ViewNode {
  const f = st.f;
  const { areas, repos } = boardChoices(rows);
  const flt: ViewNode = {
    t: "form",
    id: BOARD_PART.flt,
    fields: [
      { name: "done", label: "显示已完成", type: "switch", value: f.done },
      { name: "star", label: "只看重点", type: "switch", value: f.star },
      { name: "issue", label: "只看关联了 issue 的", type: "switch", value: f.issue },
      ...TODO_BOARD_PRIOS.map((p): ViewField => ({ name: `p${p}`, label: TODO_PRIO_LABEL[p]!, type: "switch", value: f.prios.includes(p) })),
    ],
    actions: [act(BOARD_CALL.filter, "筛选", { part: BOARD_PART.flt })],
    auto: true,
  };
  const nodes: ViewNode[] = [flt, choiceForm(BOARD_PART.area, "a", "分区 (不选为全部)", areas, f.areas, (a) => a)];
  if (repos.length > 1) nodes.push(choiceForm(BOARD_PART.repo, "r", "仓库 (不选为全部)", repos, f.repos, (r) => (r === TODO_NO_REPO ? r : repoName(r))));
  if (boardFiltered(f)) nodes.push({ t: "actions", items: [act(BOARD_CALL.clear, "清除筛选")] });
  return { t: "section", title: "筛选", summary: filterSummary(st), fold: true, nodes };
}

/** 整个看板界面; rows 是当前来源的全部待办 (算进度, 认上级与前置)。 */
export function todoBoardView(inp: BoardInput): PluginView {
  const { st, now } = inp;
  const tz = inp.tz ?? TODO_BOARD_TZ;
  const ro = inp.ro === true;
  const scope = inp.channel && !st.all ? inp.channel : undefined;
  const mine = inp.rows.filter((r) => !scope || r.grp === scope);
  // 按派活方看与接下来: 已完成总在 (前者等主人勾选清除, 后者折在最后)
  const keepDone = st.axis === "lead" || st.axis === "next";
  const shown = mine.filter(boardKeep(keepDone ? { ...st.f, done: true } : st.f));
  const c: Ctx = { idx: new BoardIndex(inp.rows), flow: flowOf(inp.rows), now, left: BOARD_MAX_ITEMS, cut: 0 };
  const top: ViewNode[] = [...pickNodes(st, inp.channel, inp.sources), filterNode(st, mine)];
  if (mine.length) {
    const done = mine.filter((r) => boardEnded(r.t)).length;
    top.push({ t: "progress", i: done, n: mine.length, label: `完成 ${done} / ${mine.length}`, tone: "success" });
  }
  const view = (nodes: ViewNode[]): PluginView => ({ v: 1, nodes: [...top, ...nodes], refresh: { data: true } });
  if (st.axis === REVIEW_AXIS) return view(reviewQueueNodes(mine, now));
  top.push(...reviewBanner(mine, act(BOARD_CALL.pick, "看待我评审", { axis: REVIEW_AXIS })));
  if (!mine.length) return view([{ t: "empty", text: "还没有待办。点新建, 或在群里丢个想法。" }]);
  if (!shown.length) return view([{ t: "empty", text: "筛选后没有待办。" }, ...(boardFiltered(st.f) ? [{ t: "actions" as const, items: [act(BOARD_CALL.clear, "清除筛选")] }] : [])]);
  const o: LineOpt = { area: st.axis !== "area", repo: st.axis !== "repo", lead: true };
  const body = st.axis === "next" ? nextBody(c, shown, ro, { ...o, area: true }) : st.axis === "state" ? [kanbanBody(c, shown, ro, o)] : listBody(c, shown, st, ro, o, inp.shared ?? {}, tz);
  const more: ViewNode[] = c.cut > 0 ? [{ t: "text", text: `还有 ${c.cut} 条没列出, 用筛选缩小范围。`, tone: "muted", size: "s" }] : [];
  return view([...body, ...more]);
}

/** 移列: 目标列 id 就是状态; 不认识的返回 null。 */
export const boardTarget = (to: unknown): TodoState | null => (TODO_BOARD_COLS.some((c) => c.state === to) ? (to as TodoState) : null);
