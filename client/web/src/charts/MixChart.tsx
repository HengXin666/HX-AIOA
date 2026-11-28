// 混合走势图: 与 HX-UI PR "feat(data): MixChart" 同一份实现 (#167); HX-UI 发版后删掉本文件, 改从 @hx/ui/data 引
import {
  formatCompact,
  toConfig,
  useChartAnimation,
  type ChartAnimationOptions,
  type SeriesSpec,
} from "@hx/ui/data";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@hx/ui/ui/chart";
import { cn } from "@hx/ui/utils";
import { useMemo, useState } from "react";
import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  XAxis,
  YAxis,
} from "recharts";

/** 一条系列怎么画: 柱, 实线, 虚线, 只画点, 面积 */
export type MixStyle = "bar" | "line" | "dashed" | "dots" | "area";
export interface MixSeries extends SeriesSpec {
  style?: MixStyle;
  /** 用哪根轴, 默认左轴; 左轴系列全隐藏时右轴系列挪到左边画 (单轴) */
  axis?: "left" | "right";
}

export interface MixChartProps {
  data: object[];
  x: string;
  series: MixSeries[];
  /** 受控的隐藏系列 (key); 不传时组件自己记 */
  hidden?: string[];
  onHiddenChange?: (hidden: string[]) => void;
  /** 图例: 可点选显隐, 每项带范围合计; 默认 true */
  legend?: boolean;
  /** 合计的写法, 默认 formatCompact */
  totalFormatter?: (v: number) => string;
  leftFormatter?: (v: number) => string;
  rightFormatter?: (v: number) => string;
  xFormatter?: (v: string) => string;
  height?: number;
  className?: string;
  animation?: ChartAnimationOptions;
}

const BAR_MAX = 18;
const DASH = "5 4";

function Swatch({ style, color }: { style: MixStyle; color: string }) {
  if (style === "bar")
    return (
      <span className="size-2.5 rounded-[2px]" style={{ background: color }} />
    );
  if (style === "dots")
    return (
      <span className="size-2 rounded-full" style={{ background: color }} />
    );
  if (style === "area")
    return (
      <span
        className="h-2.5 w-3.5 rounded-[2px] border-t-2"
        style={{
          borderColor: color,
          background: `color-mix(in oklab, ${color} 22%, transparent)`,
        }}
      />
    );
  return (
    <span
      className="w-3.5 border-t-2"
      style={{
        borderColor: color,
        borderTopStyle: style === "dashed" ? "dashed" : "solid",
      }}
    />
  );
}

/**
 * 混合走势图: 每条系列各选画法 (柱 / 线 / 虚线 / 点 / 面积) 与左右轴, 图例点选显隐并带合计.
 * 量级差得远的放两根轴 (比如提交数在右, PR / Issue / 评论在左); 只剩一根轴的系列时自动单轴.
 */
export function MixChart({
  data,
  x,
  series,
  hidden: hiddenProp,
  onHiddenChange,
  legend = true,
  totalFormatter = formatCompact,
  leftFormatter,
  rightFormatter,
  xFormatter,
  height = 260,
  className,
  animation,
}: MixChartProps) {
  const [own, setOwn] = useState<string[]>([]);
  const hidden = hiddenProp ?? own;
  const toggle = (key: string) => {
    const next = hidden.includes(key)
      ? hidden.filter((k) => k !== key)
      : [...hidden, key];
    if (hiddenProp === undefined) setOwn(next);
    onHiddenChange?.(next);
  };
  const anim = useChartAnimation({ match: "index", ...animation }, data.length);
  const colored = series.map((s, i) => ({
    ...s,
    style: s.style ?? "line",
    color: s.color ?? `var(--chart-${(i % 5) + 1})`,
  }));
  const totals = useMemo(
    () =>
      Object.fromEntries(
        series.map((s) => [
          s.key,
          data.reduce(
            (n, d) => n + (Number((d as Record<string, unknown>)[s.key]) || 0),
            0,
          ),
        ]),
      ),
    [data, series],
  );
  const shown = colored.filter((s) => !hidden.includes(s.key));
  const hasLeft = shown.some((s) => s.axis !== "right");
  const hasRight = hasLeft && shown.some((s) => s.axis === "right");
  const axisOf = (s: MixSeries) => (hasRight && s.axis === "right" ? "r" : "l");
  const rightColor = hasRight
    ? shown.filter((s) => s.axis === "right").map((s) => s.color)[0]
    : undefined;
  const sameRight =
    hasRight &&
    new Set(shown.filter((s) => s.axis === "right").map((s) => s.color))
      .size === 1;
  return (
    <div className={cn("flex w-full flex-col gap-2", className)}>
      {legend && (
        <div className="flex flex-wrap gap-1">
          {colored.map((s) => {
            const off = hidden.includes(s.key);
            return (
              <button
                key={s.key}
                type="button"
                aria-pressed={!off}
                onClick={() => toggle(s.key)}
                className={cn(
                  "flex items-center gap-1.5 rounded-md px-2 py-1 text-xs transition-[opacity,background-color] hover:bg-muted",
                  off && "opacity-40",
                )}
              >
                <Swatch style={s.style} color={s.color} />
                <span className="text-muted-foreground">{s.label}</span>
                <span className="font-medium tabular-nums text-foreground">
                  {totalFormatter(totals[s.key] ?? 0)}
                </span>
              </button>
            );
          })}
        </div>
      )}
      <ChartContainer
        config={toConfig(colored)}
        className="w-full"
        style={{ height }}
      >
        <ComposedChart
          data={data}
          margin={{ left: 4, right: hasRight ? 4 : 12, top: 8 }}
        >
          <CartesianGrid vertical={false} strokeDasharray="3 3" />
          <XAxis
            dataKey={x}
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            minTickGap={12}
            tickFormatter={xFormatter}
          />
          <YAxis
            yAxisId="l"
            tickLine={false}
            axisLine={false}
            width={36}
            allowDecimals={false}
            tickFormatter={leftFormatter ?? formatCompact}
          />
          {hasRight && (
            <YAxis
              yAxisId="r"
              orientation="right"
              tickLine={false}
              axisLine={false}
              width={36}
              allowDecimals={false}
              tick={sameRight ? { fill: rightColor } : undefined}
              tickFormatter={rightFormatter ?? formatCompact}
            />
          )}
          <ChartTooltip
            cursor={{ stroke: "var(--border)", strokeWidth: 1 }}
            content={
              <ChartTooltipContent
                labelFormatter={
                  xFormatter ? (v) => xFormatter(String(v)) : undefined
                }
              />
            }
          />
          {shown.map((s) => {
            const y = axisOf(s);
            const stroke = `var(--color-${s.key})`;
            if (s.style === "bar")
              return (
                <Bar
                  key={s.key}
                  yAxisId={y}
                  dataKey={s.key}
                  fill={stroke}
                  radius={[4, 4, 0, 0]}
                  maxBarSize={BAR_MAX}
                  {...anim}
                />
              );
            if (s.style === "area")
              return (
                <Area
                  key={s.key}
                  yAxisId={y}
                  dataKey={s.key}
                  type="monotone"
                  stroke={stroke}
                  strokeWidth={2}
                  fill={stroke}
                  fillOpacity={0.14}
                  dot={false}
                  activeDot={{ r: 4 }}
                  {...anim}
                />
              );
            if (s.style === "dots")
              return (
                <Line
                  key={s.key}
                  yAxisId={y}
                  dataKey={s.key}
                  stroke="transparent"
                  strokeWidth={0}
                  dot={{ r: 3.5, fill: stroke, strokeWidth: 0 }}
                  activeDot={{ r: 5, fill: stroke }}
                  legendType="circle"
                  {...anim}
                />
              );
            return (
              <Line
                key={s.key}
                yAxisId={y}
                dataKey={s.key}
                type="monotone"
                stroke={stroke}
                strokeWidth={2}
                strokeDasharray={s.style === "dashed" ? DASH : undefined}
                dot={false}
                activeDot={{ r: 4, strokeWidth: 0, fill: stroke }}
                {...anim}
              />
            );
          })}
        </ComposedChart>
      </ChartContainer>
    </div>
  );
}
