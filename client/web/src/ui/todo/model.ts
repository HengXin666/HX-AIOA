import type { TodoEvery, TodoEveryUnit, TodoState } from "@hx-aioa/protocol";
import { DEFAULT_TODO_GROUP, type Todo } from "../../core/todos";

export { finished } from "./tree";

// 待办的文案与小工具 (对照安卓 todo/TodoModel.kt): 详情, 编辑, 消息下挂的待办与总览卡用; 看板的看法与筛选在协议 todo-board-model.ts
export const STATES: TodoState[] = ["open", "doing", "hold", "done"];
export const STATE_LABEL: Record<TodoState, string> = { open: "待进行", doing: "进行中", hold: "挂起", done: "已完成", dropped: "已放弃" };
export const PRIO_LABEL = { 1: "急", 2: "普通", 3: "以后" } as const;
export const PRIOS = [1, 2, 3] as const;
export const PRESET_AREAS = ["生活", "开发", "工作", "学习"];
export const AREA_NONE = "未分区";
const DAY = 86_400_000;
const HOUR = 3_600_000;
const MINUTE = 60_000;

// 不填分区时: 关联了仓库算开发, 其余未分区
export const areaOf = (t: Todo) => t.area || (t.repo ? "开发" : AREA_NONE);
export const areasOf = (rows: Todo[]) => [...new Set([...PRESET_AREAS, ...rows.flatMap((t) => (t.area ? [t.area] : []))])];
export const repoName = (repo: string) => repo.split("/")[1] ?? repo;

/** 在 "全部" 里新建时放哪个群: 待办插件的群优先, 否则待办最多的群。 */
export function homeGroup(rows: Todo[]): string {
  if (rows.some((t) => t.channel === DEFAULT_TODO_GROUP)) return DEFAULT_TODO_GROUP;
  const count = new Map<string, number>();
  for (const t of rows) count.set(t.channel, (count.get(t.channel) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? DEFAULT_TODO_GROUP;
}

const pad = (n: number) => String(n).padStart(2, "0");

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
