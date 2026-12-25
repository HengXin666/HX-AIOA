import { MAX_TODO_AREA, MAX_TODO_EVERY, MAX_TODO_NOTE, TODO_EVERY_UNITS, TODO_PRIORITIES, type TodoEvery, type TodoEveryUnit, type TodoInput, type TodoItem, type TodoPriority, type TodoState } from "./plugin";
import { MAX_TODO_TITLE } from "./plugin-todo";
import type { ViewScalar } from "./plugin-view";
import { TODO_BOARD_TZ } from "./todo-board-model";

// 待办详情与编辑 (#1310): 位置, 截止的写法, 表单值转成改动; 界面在 todo-item-view.ts, 两端只按通用节点画
// 详情借看板挂在 app.page 的那一项: ctx.path = todo/<群>/<待办 id>[?new=1&parent=&area=&owner=]
export const TODO_ITEM_PREFIX = "todo/";
export type TodoItemRef = { channel: string; id: string; fresh?: boolean; parent?: string; area?: string; owner?: string };
export const ITEM_CALL = { set: "set", star: "star", edit: "edit", sub: "sub", cancel: "cancel", save: "save", remove: "remove", undo: "undo", check: "check", open: "open" } as const;
// 编辑表单里前置至多列几条 (表单至多 20 个字段, 其余 12 个是待办本身的)
export const ITEM_MAX_AFTER = 8;
export const ITEM_REMINDS = [0, 5, 15, 30, 60, 120, 1440];
export const ITEM_DEFAULT_REMIND = 15;
export const ITEM_OFF = "off";
const EVENING = 21;
const MORNING = 9;
const DATE_ONLY_HOUR = 18;
const DAY_MS = 86_400_000;
const MIN_MS = 60_000;
const QUICK = { 今晚: "tonight", 明早: "tomorrow", 下周一: "monday" } as const;

const Q = { fresh: "new", parent: "parent", area: "area", owner: "owner" } as const;

/** 详情的 ctx.path; 群与 id 各自编码, 新建与上级等放查询串。 */
export function todoItemPath(r: TodoItemRef): string {
  const q = new URLSearchParams();
  if (r.fresh) q.set(Q.fresh, "1");
  if (r.parent) q.set(Q.parent, r.parent);
  if (r.area) q.set(Q.area, r.area);
  if (r.owner) q.set(Q.owner, r.owner);
  const s = q.toString();
  return `${TODO_ITEM_PREFIX}${encodeURIComponent(r.channel)}/${encodeURIComponent(r.id)}${s ? `?${s}` : ""}`;
}

/** 读回 ctx.path; 不是详情的返回 null。 */
export function todoItemOf(path: string | undefined): TodoItemRef | null {
  if (!path?.startsWith(TODO_ITEM_PREFIX)) return null;
  const [head, query = ""] = path.slice(TODO_ITEM_PREFIX.length).split("?", 2) as [string, string?];
  const [ch, id] = head.split("/");
  if (!ch || !id) return null;
  try {
    const q = new URLSearchParams(query);
    const opt = (k: string) => q.get(k) || undefined;
    return { channel: decodeURIComponent(ch), id: decodeURIComponent(id), ...(q.get(Q.fresh) ? { fresh: true } : {}), ...(opt(Q.parent) ? { parent: opt(Q.parent) } : {}), ...(opt(Q.area) ? { area: opt(Q.area) } : {}), ...(opt(Q.owner) ? { owner: opt(Q.owner) } : {}) };
  } catch {
    return null;
  }
}

/** 新待办 id, 同两端 newTodoId。 */
export const newItemId = (now: number): string => `m-${now.toString(36)}`;

const pad = (n: number) => String(n).padStart(2, "0");
const local = (ts: number, tz: number) => new Date(ts + tz * MIN_MS);
const fromLocal = (y: number, m: number, d: number, h: number, min: number, tz: number) => Date.UTC(y, m, d, h, min) - tz * MIN_MS;

/** 截止写成 "2026-12-31 18:00" (按 tz); 今年的同样写全, 表单里好改。 */
export function itemDueText(due: number, tz = TODO_BOARD_TZ): string {
  const d = local(due, tz);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

function quickDue(kind: (typeof QUICK)[keyof typeof QUICK], now: number, tz: number): number {
  const d = local(now, tz);
  const [y, m, day] = [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()];
  const at =
    kind === "tonight" ? fromLocal(y, m, day, EVENING, 0, tz) : kind === "tomorrow" ? fromLocal(y, m, day + 1, MORNING, 0, tz) : fromLocal(y, m, day + ((8 - d.getUTCDay()) % 7 || 7), MORNING, 0, tz);
  return at < now ? at + DAY_MS : at;
}

const DUE_RE = /^(?:(\d{4})[-/.])?(\d{1,2})[-/.](\d{1,2})(?:[ T]+(\d{1,2}):(\d{2}))?$/;

/** 截止的写法: 空为不设; 今晚 / 明早 / 下周一; [年-]月-日 [时:分] (不写时间是 18:00, 不写年是今年)。认不出返回 undefined。 */
export function parseItemDue(text: string, now: number, tz = TODO_BOARD_TZ): number | null | undefined {
  const s = text.trim();
  if (!s) return null;
  if (s in QUICK) return quickDue(QUICK[s as keyof typeof QUICK], now, tz);
  const m = DUE_RE.exec(s);
  if (!m) return undefined;
  const y = m[1] ? Number(m[1]) : local(now, tz).getUTCFullYear();
  const [mo, d, h, min] = [Number(m[2]) - 1, Number(m[3]), m[4] ? Number(m[4]) : DATE_ONLY_HOUR, m[5] ? Number(m[5]) : 0];
  if (mo < 0 || mo > 11 || d < 1 || d > 31 || h > 23 || min > 59) return undefined;
  const at = fromLocal(y, mo, d, h, min, tz);
  return local(at, tz).getUTCDate() === d ? at : undefined;
}

const str = (v: ViewScalar | undefined) => (typeof v === "string" ? v : v === undefined ? "" : String(v));
const on = (v: ViewScalar | undefined) => v === true || v === "true";

/** 表单里的前置开关: 字段 a<序号>, 动作参数 a_<序号> 是对应的待办 id; 没列出的原来的前置原样留着。 */
export function itemAfterOf(form: Record<string, ViewScalar>, old: readonly string[] = []): string[] {
  const listed = new Map<string, boolean>();
  for (let i = 0; i < ITEM_MAX_AFTER; i++) {
    const id = form[`a_${i}`];
    if (typeof id === "string" && id) listed.set(id, on(form[`a${i}`]));
  }
  return [...new Set([...[...listed].filter(([, v]) => v).map(([k]) => k), ...old.filter((id) => !listed.has(id))])];
}

/**
 * 编辑表单的值转成写入: 标题, 说明, 状态, 优先级, 分区 (自定义优先), 截止, 提醒, 响铃, 周期, 重点, 前置;
 * 没有截止时提醒, 响铃与周期一起去掉 (服务端要求先有截止)。返回错误文字或改动。
 */
export function itemPatchOf(form: Record<string, ViewScalar>, id: string, old: TodoItem | null, now: number, tz = TODO_BOARD_TZ): TodoInput | string {
  const title = str(form.title).trim();
  if (!title || title.length > MAX_TODO_TITLE) return `标题为 1 到 ${MAX_TODO_TITLE} 字`;
  const note = str(form.note).trim();
  if (note.length > MAX_TODO_NOTE) return `说明最多 ${MAX_TODO_NOTE} 字`;
  const area = (str(form.areaNew).trim() || str(form.area).trim()).slice(0, MAX_TODO_AREA);
  const due = parseItemDue(str(form.due), now, tz);
  if (due === undefined) return "截止写成 今晚 / 明早 / 下周一, 或 2026-12-31 18:00";
  const prio = Number(form.prio);
  const state = str(form.state) as TodoState;
  // 已放弃的在表单里显示成已完成, 没改就保持原样
  const keep = old?.state === "dropped" && state === "done";
  const remind = due !== null && str(form.remind) !== ITEM_OFF && str(form.remind) !== "" ? Number(form.remind) : null;
  const unit = str(form.every) as TodoEveryUnit;
  const n = Math.min(MAX_TODO_EVERY, Math.max(1, Math.floor(Number(form.everyN) || 1)));
  const day = old?.every?.day && (unit === "month" || unit === "year") ? { day: old.every.day } : {};
  const every: TodoEvery | null = due !== null && (TODO_EVERY_UNITS as readonly string[]).includes(unit) ? { unit, n, tz, ...day } : null;
  const after = itemAfterOf(form, old?.after);
  return {
    id,
    title,
    note: note || null,
    ...(keep ? {} : { state }),
    prio: ((TODO_PRIORITIES as readonly number[]).includes(prio) ? prio : 2) as TodoPriority,
    area: area || null,
    due,
    remind,
    alarm: remind !== null && on(form.alarm) ? true : null,
    every,
    star: on(form.star) ? true : null,
    after: after.length ? after : null,
  };
}
