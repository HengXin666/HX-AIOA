import type { ViewTone } from "./plugin-view";

// ---- 1.9 (#1259): 柱状图; 通用节点, 不点名哪个插件 ----
/** 最多几格 (14 天, 12 周, 24 小时都放得下), 最多几个系列 (多于 1 个时堆叠); 两端同值。 */
export const MAX_BARS = 60;
export const MAX_BAR_SERIES = 4;
/** 一个系列: label 进图例与提示, tone 是柱的颜色 (default 为主色), values 与横轴标签一一对应, 不小于 0。 */
export type ViewBarSeries = { label: string; values: number[]; tone?: ViewTone };
/**
 * 柱状图节点 (KitBars): labels 是每格的横轴标签 (客户端只标头, 中, 尾三格); 一个系列时高亮 focus 那格 (默认最后一格, -1 不高亮),
 * 别的格变淡; 多个系列时堆叠并带图例。title / value 是图上方一行 (如 "提交" "86 次"), note 是图下一行说明, avg 画一条均值虚线。
 * line (1.11, #1300): 叠一条线, 用自己的一根轴 (双轴: 柱一根, 线一根), 量级不同也都看得清; 有 line 时不高亮也不画均值线, 按住 / 悬停看每格各系列的数。
 */
export type ViewBarsNode = { t: "bars"; labels: string[]; series: ViewBarSeries[]; line?: ViewBarSeries; title?: string; value?: string; note?: string; avg?: number; focus?: number; empty?: string };

type Checker = { text: (v: unknown, opt?: boolean) => boolean; tone: (v: unknown) => boolean; fail: (at: string, msg: string) => void; count: (n: number) => void };

const num = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0;

/** 柱状图节点的校验, 由 plugin-view.ts 的 checkPluginView 调。 */
export function checkBarsNode(k: Checker, at: string, n: Record<string, unknown>): void {
  if (!k.text(n.title, true) || !k.text(n.value, true) || !k.text(n.note, true) || !k.text(n.empty, true)) k.fail(at, "title / value / note / empty 太长");
  const labels = n.labels;
  if (!Array.isArray(labels) || labels.length > MAX_BARS || !labels.every((s) => k.text(s))) return k.fail(`${at}.labels`, `labels 是至多 ${MAX_BARS} 个字符串`);
  if (n.avg !== undefined && !num(n.avg)) k.fail(at, "avg 是不小于 0 的数");
  if (n.focus !== undefined && !(Number.isInteger(n.focus) && (n.focus as number) >= -1 && (n.focus as number) < labels.length)) k.fail(at, "focus 是 -1 或某一格的下标");
  const series = n.series;
  if (!Array.isArray(series) || !series.length || series.length > MAX_BAR_SERIES) return k.fail(`${at}.series`, `series 要有 1 到 ${MAX_BAR_SERIES} 个`);
  k.count(labels.length * series.length);
  const one = (s: unknown, here: string) => {
    if (typeof s !== "object" || s === null || Array.isArray(s)) return k.fail(here, "一个系列要是对象");
    const v = s as Record<string, unknown>;
    if (!k.text(v.label) || !k.tone(v.tone)) k.fail(here, "系列要有 label, tone 要对");
    if (!Array.isArray(v.values) || v.values.length !== labels.length || !v.values.every(num)) k.fail(here, "values 要与 labels 一样长, 每个不小于 0");
  };
  series.forEach((s, i) => one(s, `${at}.series[${i}]`));
  if (n.line !== undefined) {
    one(n.line, `${at}.line`);
    k.count(labels.length);
  }
}
