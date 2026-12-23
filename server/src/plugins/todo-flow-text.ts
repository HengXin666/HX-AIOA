import type { ViewTone } from "@hx-aioa/protocol";
import { DEFAULT_TZ_MIN } from "./todo-plan";

// 依赖流界面 (#1104) 的时间写法, 照 NextTodo docs/ui.md 事项行: "今天 18:00" "明天" "周五" "11月20日", 不是今年带年份
const MIN_MS = 60_000;
const DAY_MS = 86_400_000;
const WEEK = ["日", "一", "二", "三", "四", "五", "六"];
const WEEK_AHEAD = 6;
export const SOON_DAYS = 7;

const local = (ts: number, tz: number) => new Date(ts + tz * MIN_MS);
/** 本地日序号 (自 1970 起第几天), 比日子先后用。 */
export const dayNo = (ts: number, tz = DEFAULT_TZ_MIN): number => Math.floor((ts + tz * MIN_MS) / DAY_MS);
const pad = (n: number) => String(n).padStart(2, "0");

/** 截止时间的写法; 0 点与 23:59 当作只定了日子, 不写钟点。 */
export function dueText(due: number, now: number, tz = DEFAULT_TZ_MIN): string {
  const d = local(due, tz);
  const n = local(now, tz);
  const hm = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  const clock = hm === "00:00" || hm === "23:59" ? "" : ` ${hm}`;
  const gap = dayNo(due, tz) - dayNo(now, tz);
  if (gap === 0) return `今天${clock}`;
  if (gap === 1) return `明天${clock}`;
  if (gap === -1) return `昨天${clock}`;
  if (gap > 1 && gap <= WEEK_AHEAD) return `周${WEEK[d.getUTCDay()]}${clock}`;
  const md = `${d.getUTCMonth() + 1}月${d.getUTCDate()}日`;
  return `${d.getUTCFullYear() === n.getUTCFullYear() ? md : `${d.getUTCFullYear()}年${md}`}${clock}`;
}

/** 截止的颜色: 逾期红, 今天到期琥珀; 颜色只表示这两样。 */
export function dueTone(due: number, now: number, tz = DEFAULT_TZ_MIN): ViewTone | undefined {
  if (due < now) return "danger";
  return dayNo(due, tz) === dayNo(now, tz) ? "warning" : undefined;
}

/** "接下来" 按截止分组, 同 NextTodo: 已逾期, 今天, 7 天内, 以后, 无截止。 */
export const NEXT_GROUPS = ["已逾期", "今天", "7 天内", "以后", "无截止"] as const;
export type NextGroup = (typeof NEXT_GROUPS)[number];
export function nextGroup(due: number | undefined, now: number, tz = DEFAULT_TZ_MIN): NextGroup {
  if (due === undefined) return "无截止";
  if (due < now) return "已逾期";
  const gap = dayNo(due, tz) - dayNo(now, tz);
  return gap === 0 ? "今天" : gap < SOON_DAYS ? "7 天内" : "以后";
}

/** 页头日期行: "12月24日 星期四"。 */
export function dayTitle(now: number, tz = DEFAULT_TZ_MIN): string {
  const d = local(now, tz);
  return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日 星期${WEEK[d.getUTCDay()]}`;
}
