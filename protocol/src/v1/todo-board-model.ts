import type { TodoItem, TodoState } from "./plugin";
import { todoAreaOf } from "./plugin-todo";
import { todoEnded } from "./todo-next";
import type { ViewScalar } from "./plugin-view";

// 待办看板 (#1309): 原来两端各写一份的看法, 筛选与父子树, 现在只在这里算一遍, 由待办插件拼成插件界面下发
export const TODO_BOARD_AXES = [
  // 评审件 (#2025): 主人等着点头的, 排第一
  { id: "review", label: "待我评审" },
  { id: "next", label: "接下来" },
  { id: "lead", label: "派活方" },
  { id: "state", label: "看板" },
  { id: "area", label: "分区" },
  { id: "due", label: "截止" },
  { id: "date", label: "日期" },
  { id: "repo", label: "仓库" },
] as const;
export type TodoBoardAxis = (typeof TODO_BOARD_AXES)[number]["id"];
export const TODO_BOARD_PRIOS = [1, 2, 3] as const;
export const TODO_PRIO_LABEL: Record<number, string> = { 1: "急", 2: "普通", 3: "以后" };
export const TODO_PRESET_AREAS = ["生活", "开发", "工作", "学习"];
export const TODO_NO_REPO = "未关联仓库";
export const TODO_LEAD_NONE = "我自己";
export const TODO_BOARD_COLS: { state: TodoState; title: string }[] = [
  { state: "open", title: "待进行" },
  { state: "doing", title: "进行中" },
  { state: "hold", title: "挂起" },
  { state: "needs_verify", title: "待验收" },
  { state: "done", title: "已完成" },
];
const DUE_BUCKETS = ["已逾期", "今天", "明天", "7 天内", "以后", "无截止"];
const WEEK = "日一二三四五六";
const DAY_MS = 86_400_000;
const MIN_MS = 60_000;
const WEEK_DAYS = 7;
export const TODO_BOARD_TZ = 480;

/** 筛选: repos / areas 为空表示全部; 默认藏已完成。 */
export type TodoBoardFilter = { done: boolean; star: boolean; issue: boolean; prios: number[]; areas: string[]; repos: string[] };
/** 看板的视图状态: 看法, 群里看全部, 来源 (空是自己的, 否则是共享给我的所有者), 筛选; 按 (账号, 位置) 存在服务端。 */
export type TodoBoardState = { axis: TodoBoardAxis; all: boolean; src: string; f: TodoBoardFilter };
export const TODO_NO_FILTER: TodoBoardFilter = { done: false, star: false, issue: false, prios: [...TODO_BOARD_PRIOS], areas: [], repos: [] };
export const TODO_BOARD_DEFAULT: TodoBoardState = { axis: "next", all: false, src: "", f: TODO_NO_FILTER };
export const BOARD_CALL = { pick: "pick", filter: "filter", clear: "clear", check: "check", move: "move", open: "open", wipe: "wipe" } as const;
export const BOARD_PART = { flt: "flt", area: "area", repo: "repo" } as const;

const isAxis = (v: unknown): v is TodoBoardAxis => TODO_BOARD_AXES.some((a) => a.id === v);
const on = (v: unknown) => v === true || v === "true";
const strs = (v: unknown, max: number) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, max) : []);
const MAX_PICK = 50;

/** 存下来的状态读回: 不认识的字段按默认。 */
export function boardStateOf(raw: unknown): TodoBoardState {
  const r = (raw ?? {}) as Partial<Omit<TodoBoardState, "f">> & { f?: Partial<TodoBoardFilter> };
  const f: Partial<TodoBoardFilter> = r.f ?? {};
  const prios = Array.isArray(f.prios) ? f.prios.filter((p) => (TODO_BOARD_PRIOS as readonly number[]).includes(p)) : [...TODO_BOARD_PRIOS];
  return { axis: isAxis(r.axis) ? r.axis : "next", all: r.all === true, src: typeof r.src === "string" ? r.src : "", f: { done: f.done === true, star: f.star === true, issue: f.issue === true, prios, areas: strs(f.areas, MAX_PICK), repos: strs(f.repos, MAX_PICK) } };
}

export const boardFiltered = (f: TodoBoardFilter) => f.repos.length > 0 || f.areas.length > 0 || f.prios.length < TODO_BOARD_PRIOS.length || f.issue || f.star;

// 多选的表单: 字段名是 <前缀><序号>, 动作参数里带着序号到值的对照 (界面画好后数据变了也认得)
const picked = (args: Record<string, ViewScalar>, prefix: string): string[] =>
  Object.keys(args)
    .filter((k) => k.startsWith(`${prefix}_`) && on(args[`${prefix}${k.slice(prefix.length + 1)}`]))
    .map((k) => String(args[k]));

/** 视图状态类动作 (切看法, 范围, 来源, 改筛选, 清除筛选) 的新状态; 不是这类动作返回 null。 */
export function boardApply(st: TodoBoardState, call: string, args: Record<string, ViewScalar>): TodoBoardState | null {
  if (call === BOARD_CALL.pick) {
    const src = typeof args.src === "string" ? (args.src === "mine" ? "" : args.src) : st.src;
    return { ...st, axis: isAxis(args.axis) ? args.axis : st.axis, all: typeof args.scope === "string" ? args.scope === "all" : st.all, src };
  }
  if (call === BOARD_CALL.clear) return { ...st, f: { ...TODO_NO_FILTER, done: st.f.done } };
  if (call !== BOARD_CALL.filter) return null;
  if (args.part === BOARD_PART.flt) return { ...st, f: { ...st.f, done: on(args.done), star: on(args.star), issue: on(args.issue), prios: TODO_BOARD_PRIOS.filter((p) => on(args[`p${p}`])) } };
  if (args.part === BOARD_PART.area) return { ...st, f: { ...st.f, areas: picked(args, "a") } };
  if (args.part === BOARD_PART.repo) return { ...st, f: { ...st.f, repos: picked(args, "r") } };
  return null;
}

/** 看板的一行: key 是 群:id (跨群唯一)。 */
export type BoardRow = { key: string; grp: string; t: TodoItem };
export type BoardNode = { r: BoardRow; kids: BoardNode[]; done: number; total: number; above?: BoardRow };

export const boardArea = (t: TodoItem) => todoAreaOf(t);
const repoKey = (t: TodoItem) => t.repo ?? TODO_NO_REPO;
export const repoName = (repo: string) => repo.split("/")[1] ?? repo;
export const boardEnded = (t: TodoItem) => todoEnded(t.state);

export const boardKeep = (f: TodoBoardFilter) => (r: BoardRow) =>
  (f.done || !boardEnded(r.t)) && (!f.issue || r.t.issue !== undefined) && (!f.star || Boolean(r.t.star)) && f.prios.includes(r.t.prio) && (!f.repos.length || f.repos.includes(repoKey(r.t))) && (!f.areas.length || f.areas.includes(boardArea(r.t)));

/** 未完成在前, 重点在前, 截止近的在前, 再按优先级和新旧。 */
export const boardOrder = (a: BoardRow, b: BoardRow) =>
  Number(boardEnded(a.t)) - Number(boardEnded(b.t)) || Number(Boolean(b.t.star)) - Number(Boolean(a.t.star)) || (a.t.due ?? Infinity) - (b.t.due ?? Infinity) || a.t.prio - b.t.prio || b.t.created - a.t.created;

/** 全部待办的父子索引: parent 字段优先 (同群), 其次 GitHub 的父 issue。 */
export class BoardIndex {
  private readonly byKey = new Map<string, BoardRow>();
  private readonly byIssue = new Map<string, BoardRow>();
  private readonly kids = new Map<string, BoardRow[]>();
  private readonly memo = new Map<string, [number, number]>();
  constructor(rows: readonly BoardRow[]) {
    for (const r of rows) {
      this.byKey.set(r.key, r);
      if (r.t.repo && r.t.issue) this.byIssue.set(`${r.t.repo}#${r.t.issue}`, r);
    }
    for (const r of rows) {
      const p = this.parentOf(r);
      if (p) this.kids.set(p.key, [...(this.kids.get(p.key) ?? []), r]);
    }
  }
  get(key: string): BoardRow | undefined {
    return this.byKey.get(key);
  }
  parentOf(r: BoardRow): BoardRow | undefined {
    const p = (r.t.parent ? this.byKey.get(`${r.grp}:${r.t.parent}`) : undefined) ?? (r.t.gh?.parent && r.t.repo ? this.byIssue.get(`${r.t.repo}#${r.t.gh.parent}`) : undefined);
    return p && p.key !== r.key ? p : undefined;
  }
  /** 全部子孙的 [完成数, 总数]; 成环的只算一遍。 */
  progress(r: BoardRow): [number, number] {
    const hit = this.memo.get(r.key);
    if (hit) return hit;
    const out = this.walk(r, new Set());
    this.memo.set(r.key, out);
    return out;
  }
  private walk(r: BoardRow, seen: Set<string>): [number, number] {
    seen.add(r.key);
    let done = 0;
    let total = 0;
    for (const k of this.kids.get(r.key) ?? []) {
      if (seen.has(k.key)) continue;
      const [d, n] = this.walk(k, seen);
      done += d + Number(boardEnded(k.t));
      total += n + 1;
    }
    return [done, total];
  }
}

/** 显示用的森林: 父项不在 rows 里的升为根并记下上级; 成环的补成根, 一条都不丢。 */
export function boardForest(rows: readonly BoardRow[], index: BoardIndex): BoardNode[] {
  const shown = new Set(rows.map((r) => r.key));
  const kids = new Map<string, BoardRow[]>();
  const roots: [BoardRow, BoardRow | undefined][] = [];
  for (const r of rows) {
    const p = index.parentOf(r);
    if (p && shown.has(p.key)) kids.set(p.key, [...(kids.get(p.key) ?? []), r]);
    else roots.push([r, p]);
  }
  const seen = new Set<string>();
  const node = (r: BoardRow, above?: BoardRow): BoardNode => {
    seen.add(r.key);
    const sub = (kids.get(r.key) ?? []).filter((k) => !seen.has(k.key)).sort(boardOrder).map((k) => node(k));
    const [done, total] = index.progress(r);
    return { r, kids: sub, done, total, ...(above ? { above } : {}) };
  };
  const out = roots.sort((a, b) => boardOrder(a[0], b[0])).map(([r, p]) => node(r, p));
  for (const r of [...rows].sort(boardOrder)) if (!seen.has(r.key)) out.push(node(r));
  return out;
}

/** 森林按先父后子摊平, depth 是第几层。 */
export function boardFlat(nodes: readonly BoardNode[], depth = 0, out: { n: BoardNode; depth: number }[] = []): { n: BoardNode; depth: number }[] {
  for (const n of nodes) {
    out.push({ n, depth });
    boardFlat(n.kids, depth + 1, out);
  }
  return out;
}

export type BoardGroup = { key: string; title: string; nodes: BoardNode[] };
export type BoardSection = { key: string; title: string; sub: string; groups: BoardGroup[]; lead?: boolean };

const size = (n: BoardNode): number => 1 + n.kids.reduce((s, k) => s + size(k), 0);
const count = (groups: BoardGroup[]) => groups.reduce((n, g) => n + g.nodes.reduce((m, x) => m + size(x), 0), 0);
const areaIdx = (a: string) => (TODO_PRESET_AREAS.indexOf(a) < 0 ? TODO_PRESET_AREAS.length : TODO_PRESET_AREAS.indexOf(a));
const AREA_NONE = todoAreaOf(null);
const AREA_ORDER = (a: string, b: string) => Number(a === AREA_NONE) - Number(b === AREA_NONE) || areaIdx(a) - areaIdx(b) || a.localeCompare(b);
const REPO_ORDER = (a: string, b: string) => Number(a === TODO_NO_REPO) - Number(b === TODO_NO_REPO) || a.toLowerCase().localeCompare(b.toLowerCase());
const LEAD_ORDER = (a: string, b: string) => Number(a === TODO_LEAD_NONE) - Number(b === TODO_LEAD_NONE) || a.localeCompare(b);
const LEAD_RANK: Partial<Record<TodoState, number>> = { doing: 0, open: 1, hold: 2 };

function groupBy<K>(nodes: BoardNode[], key: (n: BoardNode) => K, order: (a: K, b: K) => number): [K, BoardNode[]][] {
  const m = new Map<K, BoardNode[]>();
  for (const n of nodes) m.set(key(n), [...(m.get(key(n)) ?? []), n]);
  return [...m].sort((a, b) => order(a[0], b[0]));
}

const pad = (n: number) => String(n).padStart(2, "0");
const local = (ts: number, tz: number) => new Date(ts + tz * MIN_MS);
export const boardDay = (ts: number, tz = TODO_BOARD_TZ) => {
  const d = local(ts, tz);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};
const dayIndex = (ts: number, tz: number) => Math.floor((ts + tz * MIN_MS) / DAY_MS);

/** "今天 11-25" / "昨天 11-24" / "11-20", 第二项是星期。 */
export function boardDayTitle(day: string, now: number, tz = TODO_BOARD_TZ): [string, string] {
  const week = `周${WEEK[new Date(`${day}T00:00:00Z`).getUTCDay()]}`;
  const short = day.slice(5);
  if (day === boardDay(now, tz)) return [`今天 ${short}`, week];
  if (day === boardDay(now - DAY_MS, tz)) return [`昨天 ${short}`, week];
  return [short, week];
}

/** 截止分桶: 0 逾期, 1 今天, 2 明天, 3 七天内, 4 以后, 5 无截止。 */
export function boardDueBucket(due: number | undefined, now: number, tz = TODO_BOARD_TZ): number {
  if (due === undefined) return DUE_BUCKETS.length - 1;
  if (due < now) return 0;
  const days = dayIndex(due, tz) - dayIndex(now, tz);
  return days === 0 ? 1 : days === 1 ? 2 : days < WEEK_DAYS ? 3 : 4;
}

const byRepo = (key: string, nodes: BoardNode[], noRepo = TODO_NO_REPO): BoardGroup[] =>
  groupBy(nodes, (n) => repoKey(n.r.t), REPO_ORDER).map(([repo, ns]) => ({ key: `${key}|${repo}`, title: repo === TODO_NO_REPO ? noRepo : repoName(repo), nodes: ns }));

/** 列表类看法的分节: 根的派活方 / 分区 / 截止 / 日期 / 仓库决定位置, 子待办跟着父。 */
export function boardSections(rows: readonly BoardRow[], axis: TodoBoardAxis, index: BoardIndex, now: number, tz = TODO_BOARD_TZ): BoardSection[] {
  const roots = boardForest(rows, index);
  if (axis === "lead") {
    return groupBy(roots, (n) => n.r.t.lead || TODO_LEAD_NONE, LEAD_ORDER).map(([lead, ns]) => {
      const doing = ns.filter((n) => !boardEnded(n.r.t)).sort((a, b) => (LEAD_RANK[a.r.t.state] ?? 1) - (LEAD_RANK[b.r.t.state] ?? 1) || b.r.t.updated - a.r.t.updated);
      const done = ns.filter((n) => boardEnded(n.r.t)).sort((a, b) => (b.r.t.doneAt ?? b.r.t.updated) - (a.r.t.doneAt ?? a.r.t.updated));
      const groups = [
        { key: `${lead}|doing`, title: "在做", nodes: doing },
        { key: `${lead}|done`, title: "已完成 · 勾选清除", nodes: done },
      ].filter((g) => g.nodes.length);
      return { key: `lead:${lead}`, title: lead, sub: `${doing.length} 在做 · ${done.length} 完成`, groups, lead: true };
    });
  }
  if (axis === "area") {
    return groupBy(roots, (n) => boardArea(n.r.t), AREA_ORDER).map(([area, ns]) => {
      const groups = byRepo(area, ns, "");
      return { key: area, title: area, sub: `${count(groups)} 条`, groups };
    });
  }
  if (axis === "due") {
    return groupBy(roots, (n) => boardDueBucket(n.r.t.due, now, tz), (a, b) => a - b).map(([b, ns]) => {
      const groups = groupBy(ns, (n) => boardArea(n.r.t), AREA_ORDER).map(([area, xs]) => ({ key: `due${b}|${area}`, title: area, nodes: xs }));
      return { key: `due${b}`, title: DUE_BUCKETS[b]!, sub: `${count(groups)} 条`, groups };
    });
  }
  if (axis === "date") {
    return groupBy(roots, (n) => boardDay(n.r.t.created, tz), (a, b) => b.localeCompare(a)).map(([day, ns]) => {
      const [title, week] = boardDayTitle(day, now, tz);
      const groups = byRepo(day, ns);
      return { key: day, title, sub: `${week} · ${count(groups)} 条`, groups };
    });
  }
  return groupBy(roots, (n) => repoKey(n.r.t), REPO_ORDER).map(([repo, ns]) => {
    const groups = groupBy(ns, (n) => boardDay(n.r.t.created, tz), (a, b) => b.localeCompare(a)).map(([day, xs]) => ({ key: `${repo}|${day}`, title: boardDayTitle(day, now, tz)[0], nodes: xs }));
    return { key: repo, title: repo === TODO_NO_REPO ? repo : repoName(repo), sub: `${count(groups)} 条 · ${groups.length} 天`, groups };
  });
}

/** 一条待办落在看板哪一列: 已放弃算已完成。 */
export const boardColumnOf = (t: TodoItem): TodoState => (boardEnded(t) ? "done" : t.state === "doing" || t.state === "hold" || t.state === "needs_verify" ? t.state : "open");

/** 筛选里可选的分区 (预设 + 用到的) 与仓库。 */
export function boardChoices(rows: readonly BoardRow[]): { areas: string[]; repos: string[] } {
  const areas = [...new Set([...TODO_PRESET_AREAS, ...rows.map((r) => boardArea(r.t))])].sort(AREA_ORDER);
  const repos = [...new Set(rows.map((r) => repoKey(r.t)))].sort(REPO_ORDER);
  return { areas, repos };
}
