import { type ChartConfig, ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent } from "@hx/ui/ui/chart";
import { formatCompact } from "@hx/ui/data";
import { Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, XAxis, YAxis } from "recharts";

// 柱 + 线 + 额度线 (#215): 对齐 HX-UI ComboChart, 多了参考线 (额度) 与悬停读数的格式化; 与安卓 ComboChart(limit, tipValue) 同义。
// 柱用左轴 (每段增量), 线用右轴 (累计, 预计); 额度线画在右轴, 超出范围时把轴撑开。

export type KitComboSeries = { key: string; label: string; color?: string; dashed?: boolean };
type Row = Record<string, string | number | null>;

const SERIES_COLORS = 5;
const DASH = "5 4";

export function KitCombo({
  data,
  x,
  bars,
  lines,
  limit,
  xFormatter,
  barFormatter = formatCompact,
  lineFormatter = formatCompact,
  tipLabel,
  tipValue,
  height = 220,
  className,
}: {
  data: Row[];
  x: string;
  bars: KitComboSeries[];
  lines: KitComboSeries[];
  limit?: { value: number; label: string };
  xFormatter?: (v: string) => string;
  barFormatter?: (v: number) => string;
  lineFormatter?: (v: number) => string;
  /** 悬停时的标题 (如本地时间段) */
  tipLabel?: (row: Row) => string;
  /** 悬停时某个系列的读数 (如 "1.2万 (12.0%)") */
  tipValue?: (key: string, v: number, row: Row) => string;
  height?: number;
  className?: string;
}) {
  const all = [...bars, ...lines].map((s, i) => ({ ...s, color: s.color ?? `var(--chart-${(i % SERIES_COLORS) + 1})` }));
  const config: ChartConfig = Object.fromEntries(all.map((s) => [s.key, { label: s.label, color: s.color }]));
  const label = (k: string) => all.find((s) => s.key === k)?.label ?? k;
  return (
    <ChartContainer config={config} className={`w-full ${className ?? ""}`} style={{ height }}>
      <ComposedChart data={data} margin={{ left: 4, right: 8, top: 8 }}>
        <CartesianGrid vertical={false} stroke="var(--border)" strokeOpacity={0.7} />
        <XAxis dataKey={x} tickLine={false} axisLine={false} tickMargin={8} minTickGap={16} tick={{ fontSize: 11 }} tickFormatter={xFormatter} />
        <YAxis yAxisId="l" tickLine={false} axisLine={false} width={44} tickFormatter={barFormatter} />
        <YAxis yAxisId="r" orientation="right" tickLine={false} axisLine={false} width={60} tickFormatter={lineFormatter} />
        <ChartTooltip
          cursor={{ fill: "var(--muted)", opacity: 0.5 }}
          content={
            <ChartTooltipContent
              labelFormatter={(_, p) => {
                const row = p?.[0]?.payload as Row | undefined;
                return row && tipLabel ? tipLabel(row) : "";
              }}
              formatter={(v, name, item) => (
                <span className="flex w-full items-center gap-2">
                  <span aria-hidden className="size-2 shrink-0 rounded-[2px]" style={{ background: item.color }} />
                  <span className="flex-1 text-muted-foreground">{label(String(name))}</span>
                  <span className="font-mono text-foreground tabular-nums">{tipValue ? tipValue(String(name), Number(v), item.payload as Row) : String(v)}</span>
                </span>
              )}
            />
          }
        />
        <ChartLegend content={<ChartLegendContent />} />
        {bars.map((s) => (
          <Bar key={s.key} yAxisId="l" dataKey={s.key} fill={`var(--color-${s.key})`} radius={[3, 3, 0, 0]} maxBarSize={24} isAnimationActive={false} />
        ))}
        {lines.map((s) => (
          <Line
            key={s.key}
            yAxisId="r"
            dataKey={s.key}
            type="monotone"
            stroke={`var(--color-${s.key})`}
            strokeWidth={2}
            strokeDasharray={s.dashed ? DASH : undefined}
            dot={false}
            activeDot={{ r: 4 }}
            connectNulls={false}
            isAnimationActive={false}
          />
        ))}
        {limit && (
          <ReferenceLine
            yAxisId="r"
            y={limit.value}
            stroke="var(--destructive)"
            strokeDasharray={DASH}
            ifOverflow="extendDomain"
            label={{ value: limit.label, position: "insideTopLeft", fontSize: 11, fill: "var(--muted-foreground)" }}
          />
        )}
      </ComposedChart>
    </ChartContainer>
  );
}
