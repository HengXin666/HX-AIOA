import { Donut, formatCompact, MixChart, type MixStyle } from "@hx/ui/data";
import { seriesOf } from "./tone";

// 图表 (插件界面 1.13 chart, 与安卓 KitChart 同名): 折线 / 面积 / 柱走 HX-UI MixChart, 饼 / 环走 Donut; 颜色只按系列序号取 SERIES, 插件不给色值
export type KitChartKind = "line" | "area" | "bar" | "pie" | "donut";
export type KitChartSeries = { name: string; values: number[]; series?: number };
const HEIGHT = 200;
const DONUT_SIZE = 168;
const X = "x";
const STYLE: Record<"line" | "area" | "bar", MixStyle> = { line: "line", area: "area", bar: "bar" };

/** 一张图: labels 是横轴 (饼 / 环是每块的名字), 每个系列与 labels 等长; unit 跟在读数后。 */
export function KitChart({ kind, labels, series, unit, height = HEIGHT }: { kind: KitChartKind; labels: string[]; series: KitChartSeries[]; unit?: string; height?: number }) {
  const fmt = (v: number) => (unit ? `${formatCompact(v)} ${unit}` : formatCompact(v));
  if (kind === "pie" || kind === "donut") {
    const s = series[0]!;
    const data = labels.map((l, i) => ({ key: `p${i}`, label: l, value: s.values[i] ?? 0, color: seriesOf(i) }));
    return (
      <div data-kit="chart" className="flex min-w-0 justify-center">
        <Donut data={data} centerLabel={unit ?? s.name} size={DONUT_SIZE} />
      </div>
    );
  }
  const data = labels.map((l, i) => Object.fromEntries([[X, l], ...series.map((s, j) => [`s${j}`, s.values[i] ?? 0])]));
  const spec = series.map((s, j) => ({ key: `s${j}`, label: s.name, color: seriesOf(s.series ?? j), style: STYLE[kind] }));
  return (
    <div data-kit="chart" className="min-w-0">
      <MixChart data={data} x={X} series={spec} height={height} legend={series.length > 1} leftFormatter={formatCompact} totalFormatter={fmt} />
    </div>
  );
}
