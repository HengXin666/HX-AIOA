import { nextOrder, todoFlow, type TodoEvery, type TodoEveryUnit, type TodoFlow, type TodoState } from "@hx-aioa/protocol";
import { DEFAULT_TODO_GROUP, type Todo } from "../../core/todos";
import { finished, forest, TodoIndex, todoOrder, type TodoNode, sizeOf } from "./tree";

export { finished } from "./tree";

// 待办的视图, 分组与文案 (对照安卓 todo/TodoModel.kt): 看板按状态分列, 其余是列表, 里面都是父子树
export const AXES = [
  { id: "next", label: "接下来" },
  { id: "lead", label: "派活方" },
  { id: "state", label: "看板" },
  { id: "area", label: "分区" },
  { id: "due", label: "截止" },
  { id: "date", label: "日期" },
  { id: "repo", label: "仓库" },
] as const;
export type Axis = (typeof AXES)[number]["id"];
export const DEFAULT_AXIS: Axis = "next";
export const STATES: TodoState[] = ["open", "doing", "hold", "done"];
export const STATE_LABEL: Record<TodoState, string> = { open: "待进行", doing: "进行中", hold: "挂起", done: "已完成", dropped: "已放弃" };
export const PRIO_LABEL = { 1: "急", 2: "普通", 3: "以后" } as const;
export const PRIOS = [1, 2, 3] as const;
export const PRESET_AREAS = ["生活", "开发", "工作", "学习"];
export const AREA_NONE = "未分区";
export const NO_REPO = "未关联仓库";
// 任务看板 (#1062): 没有派活方的是主人自己记的
export const LEAD_NONE = "我自己";
export const LEAD_DOING = "在做";
export const LEAD_DONE = "已完成 · 勾选清除";
const DAY = 86_400_000;
const HOUR = 3_600_000;
const MINUTE = 60_000;
const WEEK_DAYS = 7;
const DUE_BUCKETS = ["已逾期", "今天", "明天", "7 天内", "以后", "无截止"];
const WEEK = "日一二三四五六";

// 不填分区时: 关联了仓库算开发, 其余未分区
export const areaOf = (t: Todo) => t.area || (t.repo ? "开发" : AREA_NONE);
export const areasOf = (rows: Todo[]) => [...new Set([...PRESET_AREAS, ...rows.flatMap((t) => (t.area ? [t.area] : []))])];
export const repoName = (repo: string) => repo.split("/")[1] ?? repo;
const repoKey = (t: Todo) => t.repo ?? NO_REPO;

/** 在 "全部" 里新建时放哪个群: 待办插件的群优先, 否则待办最多的群。 */
export function homeGroup(rows: Todo[]): string {
  if (rows.some((t) => t.channel === DEFAULT_TODO_GROUP)) return DEFAULT_TODO_GROUP;
  const count = new Map<string, number>();
  for (const t of rows) count.set(t.channel, (count.get(t.channel) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? DEFAULT_TODO_GROUP;
}

/** 筛选: repos / areas 为空表示全部; 默认藏已完成。 */
export type TodoFilter = { repos: string[]; areas: string[]; prios: number[]; done: boolean; issue: boolean; star: boolean };
export const NO_FILTER: TodoFilter = { repos: [], areas: [], prios: [...PRIOS], done: false, issue: false, star: false };
export const keep = (f: TodoFilter) => (t: Todo) =>
  (f.done || !finished(t)) && (!f.issue || t.issue !== undefined) && (!f.star || Boolean(t.star)) && f.prios.includes(t.prio) && (!f.repos.length || f.repos.includes(repoKey(t))) && (!f.areas.length || f.areas.includes(areaOf(t)));
export const filtered = (f: TodoFilter) => f.repos.length > 0 || f.areas.length > 0 || f.prios.length < PRIOS.length || f.issue || f.star;

const pad = (n: number) => String(n).padStart(2, "0");
export const dayOf = (ts: number) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const dayIndex = (ts: number) => Math.floor((ts - new Date(ts).getTimezoneOffset() * MINUTE) / DAY);

/** "今天 11-25" / "昨天 11-24" / "11-20", 第二项是星期。 */
export function dayTitle(day: string, now = Date.now()): [string, string] {
  const d = new Date(`${day}T00:00:00`);
  const week = `周${WEEK[d.getDay()]}`;
  const short = day.slice(5);
  if (day === dayOf(now)) return [`今天 ${short}`, week];
  if (day === dayOf(now - DAY)) return [`昨天 ${short}`, week];
  return [short, week];
}

/** 截止分桶: 0 逾期, 1 今天, 2 明天, 3 七天内, 4 以后, 5 无截止。 */
export function dueBucket(due: number | undefined, now = Date.now()): number {
  if (due === undefined) return DUE_BUCKETS.length - 1;
  if (due < now) return 0;
  const days = dayIndex(due) - dayIndex(now);
  return days === 0 ? 1 : days === 1 ? 2 : days < WEEK_DAYS ? 3 : 4;
}

export type TodoGroup = { key: string; title: string; nodes: TodoNode[] };
export type Section = { key: string; title: string; sub: string; groups: TodoGroup[]; state?: TodoState };

const count = (groups: TodoGroup[]) => groups.reduce((n, g) => n + g.nodes.reduce((m, x) => m + sizeOf(x), 0), 0);
const areaIdx = (a: string) => {
  const i = PRESET_AREAS.indexOf(a);
  return i < 0 ? PRESET_AREAS.length : i;
};
const AREA_ORDER = (a: string, b: string) => Number(a === AREA_NONE) - Number(b === AREA_NONE) || areaIdx(a) - areaIdx(b) || a.localeCompare(b);
const REPO_ORDER = (a: string, b: string) => Number(a === NO_REPO) - Number(b === NO_REPO) || a.toLowerCase().localeCompare(b.toLowerCase());

function groupBy<K>(nodes: TodoNode[], key: (n: TodoNode) => K, order: (a: K, b: K) => number): [K, TodoNode[]][] {
  const m = new Map<K, TodoNode[]>();
  for (const n of nodes) m.set(key(n), [...(m.get(key(n)) ?? []), n]);
  return [...m].sort((a, b) => order(a[0], b[0]));
}

// 按仓库再分一层; 按分区看时不关联仓库的一组不画组头 (生活事务本来就没有仓库)
const byRepo = (key: string, nodes: TodoNode[], noRepo = NO_REPO): TodoGroup[] =>
  groupBy(nodes, (n) => repoKey(n.t), REPO_ORDER).map(([repo, ns]) => ({ key: `${key}|${repo}`, title: repo === NO_REPO ? noRepo : repoName(repo), nodes: ns }));

/** 一条待办落在看板哪一列: 已放弃算已完成, 不认识的状态算待进行。 */
export const columnOf = (t: Todo): TodoState => (finished(t) ? "done" : STATES.includes(t.state) ? t.state : "open");

/**
 * 按视图切成分节, 根的状态 / 分区 / 截止 / 日期 / 仓库决定位置, 子待办跟着父; all 为全部待办 (算进度, 认孤儿)。
 * 看板每列各自建树, 待进行 / 进行中 / 挂起三列总在, 已完成列只在放出已完成时出现。
 */
export function sections(rows: Todo[], axis: Axis, all: Todo[] = rows, now = Date.now()): Section[] {
  const index = new TodoIndex(all);
  if (axis === "state") {
    return STATES.filter((s) => s !== "done" || rows.some(finished)).map((s) => {
      const groups = [{ key: s, title: "", nodes: forest(rows.filter((t) => columnOf(t) === s), all, index) }];
      return { key: s, title: STATE_LABEL[s], sub: `${count(groups)} 条`, groups, state: s };
    });
  }
  const roots = forest(rows, all, index);
  if (axis === "lead") return byLead(roots);
  if (axis === "area") {
    return groupBy(roots, (n) => areaOf(n.t), AREA_ORDER).map(([area, ns]) => {
      const groups = byRepo(area, ns, "");
      return { key: area, title: area, sub: `${count(groups)} 条`, groups };
    });
  }
  if (axis === "due") {
    return groupBy(roots, (n) => dueBucket(n.t.due, now), (a, b) => a - b).map(([b, ns]) => {
      const groups = groupBy(ns, (n) => areaOf(n.t), AREA_ORDER).map(([area, xs]) => ({ key: `due${b}|${area}`, title: area, nodes: xs }));
      return { key: `due${b}`, title: DUE_BUCKETS[b]!, sub: `${count(groups)} 条`, groups };
    });
  }
  if (axis === "date") {
    return groupBy(roots, (n) => dayOf(n.t.created), (a, b) => b.localeCompare(a)).map(([day, ns]) => {
      const [title, week] = dayTitle(day, now);
      const groups = byRepo(day, ns);
      return { key: day, title, sub: `${week} · ${count(groups)} 条`, groups };
    });
  }
  return groupBy(roots, (n) => repoKey(n.t), REPO_ORDER).map(([repo, ns]) => {
    const groups = groupBy(ns, (n) => dayOf(n.t.created), (a, b) => b.localeCompare(a)).map(([day, xs]) => ({ key: `${repo}|${day}`, title: dayTitle(day, now)[0], nodes: xs }));
    return { key: repo, title: repo === NO_REPO ? repo : repoName(repo), sub: `${count(groups)} 条 · ${groups.length} 天`, groups };
  });
}

const LEAD_RANK: Partial<Record<TodoState, number>> = { doing: 0, open: 1, hold: 2 };
const leadOf = (t: Todo) => t.lead || LEAD_NONE;
const LEAD_ORDER = (a: string, b: string) => Number(a === LEAD_NONE) - Number(b === LEAD_NONE) || a.localeCompare(b);

/** 按派活方分节 (#1062): 每节 在做 (进行中在前) 与 已完成 两组, 已完成留着等主人勾选清除。 */
function byLead(roots: TodoNode[]): Section[] {
  return groupBy(roots, (n) => leadOf(n.t), LEAD_ORDER).map(([lead, ns]) => {
    const doing = ns.filter((n) => !finished(n.t)).sort((a, b) => (LEAD_RANK[a.t.state] ?? 1) - (LEAD_RANK[b.t.state] ?? 1) || b.t.updated - a.t.updated);
    const done = ns.filter((n) => finished(n.t)).sort((a, b) => (b.t.doneAt ?? b.t.updated) - (a.t.doneAt ?? a.t.updated));
    const groups = [
      { key: `${lead}|doing`, title: LEAD_DOING, nodes: doing },
      { key: `${lead}|done`, title: LEAD_DONE, nodes: done },
    ].filter((g) => g.nodes.length);
    return { key: `lead:${lead}`, title: lead, sub: `${doing.length} 在做 · ${done.length} 完成`, groups };
  });
}

/** 截止时间: 今年的省略年份, 整点零分不写时间。 */
export function dueText(due: number, now = Date.now()): string {
  const d = new Date(due);
  const day = `${d.getFullYear() === new Date(now).getFullYear() ? "" : `${d.getFullYear()}-`}${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return `${day} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 倒计时: "还有 3 天" / "2 小时后" / "逾期 1 天"; 第二项为 true 表示逾期或 24 小时内 (标红)。 */
export function countdown(due: number, now = Date.now()): [string, boolean] {
  const left = due - now;
  const abs = Math.abs(left);
  const span = abs >= DAY ? `${Math.floor(abs / DAY)} 天` : abs >= HOUR ? `${Math.floor(abs / HOUR)} 小时` : `${Math.max(1, Math.floor(abs / MINUTE))} 分钟`;
  return [left < 0 ? `逾期 ${span}` : `还有 ${span}`, left < DAY];
}

export const EVERY_UNITS: [TodoEveryUnit, string][] = [
  ["day", "天"],
  ["week", "周"],
  ["month", "个月"],
  ["year", "年"],
];
export function everyText(e: TodoEvery | undefined): string | null {
  const u = EVERY_UNITS.find((x) => x[0] === e?.unit)?.[1];
  if (!e || !u) return null;
  return e.n === 1 ? `每${u.replace("个", "")}` : `每 ${e.n} ${u}`;
}

/** 提前量 (分钟) 的选项与文案: 到点, 15 分钟, 2 小时, 1 天。 */
export const REMIND_OPTIONS = [0, 15, 120, 1440];
export const DEFAULT_REMIND = 15;
export function remindText(min: number): string {
  if (min === 0) return "到点提醒";
  if (min % 1440 === 0) return `提前 ${min / 1440} 天`;
  if (min % 60 === 0) return `提前 ${min / 60} 小时`;
  return `提前 ${min} 分钟`;
}

/** 当前时区偏移 (分钟, 东为正), 周期待办按月 / 年推期时按当地日历算。 */
export const localTz = (now = Date.now()) => -new Date(now).getTimezoneOffset();

/** 先后依赖 (#1100): after 只指同群的待办, 按群各算一遍 todoFlow, 键换成 uid (群:id)。 */
export function flowOf(rows: readonly Todo[]): Map<string, TodoFlow> {
  const byChannel = new Map<string, Todo[]>();
  for (const t of rows) byChannel.set(t.channel, [...(byChannel.get(t.channel) ?? []), t]);
  const out = new Map<string, TodoFlow>();
  for (const [ch, ts] of byChannel) for (const [id, f] of todoFlow(ts)) out.set(`${ch}:${id}`, { ...f, waiting: f.waiting.map((x) => `${ch}:${x}`), unlocks: f.unlocks.map((x) => `${ch}:${x}`) });
  return out;
}

/** 「接下来」视图的四段: 现在能做的 (nextOrder), 在等前置的, 挂起的, 已完成的 (新完成的在前)。 */
export type NextView = { next: Todo[]; blocked: Todo[]; hold: Todo[]; done: Todo[]; flow: Map<string, TodoFlow>; byUid: Map<string, Todo> };
export function nextView(rows: readonly Todo[], all: readonly Todo[] = rows): NextView {
  const flow = flowOf(all);
  const byUid = new Map(all.map((t) => [`${t.channel}:${t.id}`, t]));
  const statusOf = (t: Todo) => flow.get(`${t.channel}:${t.id}`)?.status;
  // nextOrder 按 id 认 flow, 换成按 uid 的视图再排
  const keyed = rows.map((t) => ({ ...t, id: `${t.channel}:${t.id}`, src0: t }));
  const next = nextOrder(keyed, flow).map((x) => x.src0);
  const blocked = rows.filter((t) => statusOf(t) === "blocked").sort(todoOrder);
  const hold = rows.filter((t) => statusOf(t) === "hold").sort(todoOrder);
  const done = rows.filter(finished).sort((a, b) => (b.doneAt ?? b.updated) - (a.doneAt ?? a.updated));
  return { next, blocked, hold, done, flow, byUid };
}
