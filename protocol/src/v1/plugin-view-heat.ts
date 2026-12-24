import type { ViewTone } from "./plugin-view";

// ---- 1.10 (#1196 H9 第四块): 热力格; 通用节点, 不点名哪个插件 ----
/** 最多几天 (53 周一整年都放得下), 分几档颜色 (0 不亮, 1 到 HEAT_LEVELS); 两端同值。 */
export const MAX_HEAT_DAYS = 371;
export const HEAT_LEVELS = 4;
export const HEAT_ROWS = 7;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/**
 * 热力格节点 (KitHeat): 一天一格, start 是第一格的日期 (YYYY-MM-DD), values 从早到晚每天的次数 (不小于 0);
 * 一周一列, 周一在最上, 第一列前面按星期补空格; 颜色按当段最大值分 HEAT_LEVELS 档, tone 是主色 (默认 success 绿)。
 * focus 是高亮的那格 (如今天, -1 不高亮, 默认最后一格); title / value 是格子上方一行, note 是下方一行, unit 进格子的提示 ("3 次提交")。
 */
export type ViewHeatNode = { t: "heat"; start: string; values: number[]; title?: string; value?: string; note?: string; unit?: string; tone?: ViewTone; focus?: number; empty?: string };

/** 一格的档位: 0 不亮, 其余按 max 分到 1..HEAT_LEVELS (向上取整), 两端同算法 (安卓 kitHeatLevel)。 */
export function heatLevel(v: number, max: number): number {
  if (v <= 0 || max <= 0) return 0;
  return Math.min(HEAT_LEVELS, Math.max(1, Math.ceil((v * HEAT_LEVELS) / max)));
}

/** start 那天是星期几, 周一为 0 (第一列前要补几格)。 */
export function heatPad(start: string): number {
  return (new Date(`${start}T00:00:00Z`).getUTCDay() + 6) % 7;
}

type Checker = { text: (v: unknown, opt?: boolean) => boolean; tone: (v: unknown) => boolean; fail: (at: string, msg: string) => void; count: (n: number) => void };

const num = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0;

/** 热力格节点的校验, 由 plugin-view.ts 的 checkPluginView 调。 */
export function checkHeatNode(k: Checker, at: string, n: Record<string, unknown>): void {
  if (!k.text(n.title, true) || !k.text(n.value, true) || !k.text(n.note, true) || !k.text(n.unit, true) || !k.text(n.empty, true)) k.fail(at, "title / value / note / unit / empty 太长");
  if (typeof n.start !== "string" || !DATE_RE.test(n.start) || Number.isNaN(Date.parse(`${n.start}T00:00:00Z`))) k.fail(at, "start 是 YYYY-MM-DD");
  if (!k.tone(n.tone)) k.fail(at, "tone 不对");
  const v = n.values;
  if (!Array.isArray(v) || v.length > MAX_HEAT_DAYS || !v.every(num)) return k.fail(`${at}.values`, `values 是至多 ${MAX_HEAT_DAYS} 个不小于 0 的数`);
  if (n.focus !== undefined && !(Number.isInteger(n.focus) && (n.focus as number) >= -1 && (n.focus as number) < v.length)) k.fail(at, "focus 是 -1 或某一格的下标");
  k.count(Math.ceil(v.length / HEAT_ROWS));
}
