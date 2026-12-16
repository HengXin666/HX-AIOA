import { type ChartConfig, ChartContainer, ChartTooltip, ChartTooltipContent } from "@hx/ui/ui/chart";
import { formatCompact } from "@hx/ui/data";
import { useId } from "react";
import { Area, AreaChart, Bar, CartesianGrid, ComposedChart, Line, ReferenceDot, ReferenceLine, XAxis, YAxis } from "recharts";
import { TONE } from "./tone.gen";

// 柱 + 线 + 额度线 (#215): 对齐安卓 ComboChart(limit, ticks, tipLabel, tipValue)。
// 线 (累计, 预计) 与额度线共用左边的主轴; 柱 (每段增量) 用右边的次轴, 两轴都分 4 格且网格线对齐。
// X 轴刻度画在格子的边上 (0..n), 所以能从第一格的起点一直标到最后一格的终点 (如按 UTC 的一天, 重置到重置)。
// 两边轴宽固定 (axisWidth), 同一页多张图的绘图区左右对齐; 图例可关掉, 由页面在一组图上方放一份 KitComboLegend。
// 价格一类的线用 domain="data": 主轴按数据范围取整, 不从 0 起; refs 是带名字的参考线 (低点, 目标价), dots 标出某一格上的点。

export type KitComboSeries = { key: string; label: string; color?: string; dashed?: boolean };
export type KitComboRef = { value: number; label: string; color?: string };
export type KitComboDot = { at: number; value: number; label?: string; color?: string };
type Row = Record<string, string | number | null>;

const SERIES_COLORS = 5;
const DASH = "5 4";
const GRID_STEPS = 4;
const NICE_STEPS = [1, 2, 2.5, 5, 10];
const DEFAULT_TICKS = 6;
const DEFAULT_AXIS_WIDTH = 56;
const BAR_OPACITY = 0.55;
const LIMIT_COLOR = "var(--sem-danger)";
const FONT = 11;
const HALF = 0.5;
const REF_COLOR = "var(--sem-text-muted)";
const DOT_R = 4;
// 点的标签在最右一格时不被裁掉
const DOT_PAD = 28;

/** 把最大值分成 4 格, 每格取 1 / 2 / 2.5 / 5 × 10^k, 返回 0 起的 5 个刻度。 */
export function niceTicks(max: number): number[] {
  const raw = max > 0 ? max / GRID_STEPS : 1;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = (NICE_STEPS.find((s) => s * mag >= raw) ?? 10) * mag;
  return Array.from({ length: GRID_STEPS + 1 }, (_, i) => i * step);
}

/** 把 [lo, hi] 分成约 4 格, 刻度取 1 / 2 / 2.5 / 5 × 10^k 的整数倍, 两端向外取整; lo = hi 时上下各留一格。 */
export function niceRange(lo: number, hi: number): number[] {
  const raw = hi > lo ? (hi - lo) / GRID_STEPS : Math.abs(hi) || 1;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = (NICE_STEPS.find((s) => s * mag >= raw) ?? 10) * mag;
  const start = Math.floor(lo / step) * step - (hi > lo ? 0 : step);
  const end = Math.ceil(hi / step) * step + (hi > lo ? 0 : step);
  return Array.from({ length: Math.round((end - start) / step) + 1 }, (_, i) => start + i * step);
}

const colored = (list: KitComboSeries[], from = 0) => list.map((s, i) => ({ ...s, color: s.color ?? `var(--sem-chart-${((from + i) % SERIES_COLORS) + 1})` }));
const keysOf = (list: KitComboSeries[]) => list.map((s) => s.key);
const maxOf = (data: Row[], keys: string[]) => Math.max(0, ...data.flatMap((r) => keys.map((k) => Number(r[k] ?? 0) || 0)));
const valuesOf = (data: Row[], keys: string[]) => data.flatMap((r) => keys.map((k) => r[k]).filter((v): v is number => typeof v === "number" && Number.isFinite(v)));

/** 一组图共用的图例: 柱是小方块, 线是短横 (预计线是虚线), 额度是红色虚线。 */
export function KitComboLegend({ bars, lines, limit, refs = [] }: { bars: KitComboSeries[]; lines: KitComboSeries[]; limit?: string; refs?: KitComboRef[] }) {
  const items = [
    ...colored(bars).map((s) => ({ ...s, bar: true })),
    ...colored(lines, bars.length).map((s) => ({ ...s, bar: false })),
    ...(limit ? [{ key: "_limit", label: limit, color: LIMIT_COLOR, dashed: true, bar: false }] : []),
    ...refs.map((r, i) => ({ key: `_ref${i}`, label: r.label, color: r.color ?? REF_COLOR, dashed: true, bar: false })),
  ];
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-sem-text-muted">
      {items.map((s) => (
        <span key={s.key} className="inline-flex items-center gap-1.5">
          {s.bar ? (
            <span aria-hidden className="size-2.5 rounded-[2px]" style={{ background: s.color, opacity: BAR_OPACITY }} />
          ) : (
            <span aria-hidden className="w-3.5 border-t-2" style={{ borderColor: s.color, borderTopStyle: s.dashed ? "dashed" : "solid" }} />
          )}
          {s.label}
        </span>
      ))}
    </div>
  );
}

export function KitCombo({
  data,
  bars,
  lines,
  limit,
  refs = [],
  dots = [],
  domain = "zero",
  ticks,
  xFormatter = String,
  barFormatter = formatCompact,
  lineFormatter = formatCompact,
  lineAxisLabel,
  barAxisLabel,
  tipLabel,
  tipValue,
  legend = true,
  axisWidth = DEFAULT_AXIS_WIDTH,
  height = 220,
  className,
}: {
  /** 每格一行, 按顺序排在 X 轴上 */
  data: Row[];
  bars: KitComboSeries[];
  lines: KitComboSeries[];
  /** 额度: 画在线的主轴 (左) 上, 轴会撑到能看见它 */
  limit?: { value: number; label: string };
  /** 带名字的参考线 (虚线, 默认灰色), 画在主轴上, 轴会撑到能看见它们 */
  refs?: KitComboRef[];
  /** 第 at 格上标一个点 (如现价), label 写在点上方 */
  dots?: KitComboDot[];
  /** 主轴范围: zero 从 0 起 (累计量), data 按数据与参考线的范围取整 (价格) */
  domain?: "zero" | "data";
  /** 要写出来的格子边 (0..data.length), 默认均匀取约 6 个 */
  ticks?: number[];
  /** 格子边的标签 (边 i 是第 i 格的起点, 边 n 是最后一格的终点) */
  xFormatter?: (edge: number) => string;
  barFormatter?: (v: number) => string;
  lineFormatter?: (v: number) => string;
  /** 主轴 (左, 线) 与次轴 (右, 柱) 的名字与单位, 写在图的左上与右上 */
  lineAxisLabel?: string;
  barAxisLabel?: string;
  /** 悬停时的标题 (如本地时间段) */
  tipLabel?: (row: Row) => string;
  /** 悬停时某个系列的读数 (如 "1.2万 (12.0%)") */
  tipValue?: (key: string, v: number, row: Row) => string;
  /** 每张图下面的图例; 一组图共用时关掉, 改放一份 KitComboLegend */
  legend?: boolean;
  /** 两边 Y 轴的宽度, 同一组图取同一个值才能对齐 */
  axisWidth?: number;
  height?: number;
  className?: string;
}) {
  const n = data.length;
  const cBars = colored(bars);
  const cLines = colored(lines, bars.length);
  const all = [...cBars, ...cLines];
  const config: ChartConfig = Object.fromEntries(all.map((s) => [s.key, { label: s.label, color: s.color }]));
  const label = (k: string) => all.find((s) => s.key === k)?.label ?? k;
  // 第 i 格画在 i + 0.5, 格子边正好是整数, 刻度落在边上
  const rows = data.map((r, i) => ({ ...r, _x: i + HALF }));
  const lineVals = valuesOf(data, keysOf(lines));
  const dataMin = Math.min(...lineVals);
  const marks = [...(limit ? [limit.value] : []), ...refs.map((r) => r.value), ...dots.map((d) => d.value)];
  const seen = [...lineVals, ...marks];
  const lineTicks = domain === "data" && seen.length ? niceRange(Math.min(...seen), Math.max(...seen)) : niceTicks(Math.max(maxOf(data, keysOf(lines)), ...marks, 0));
  const barTicks = niceTicks(maxOf(data, keysOf(bars)));
  const every = Math.max(1, Math.ceil(n / DEFAULT_TICKS));
  const xTicks = (ticks ?? Array.from({ length: Math.floor(n / every) + 1 }, (_, i) => i * every)).filter((t) => t >= 0 && t <= n);
  const axis = { tickLine: false, axisLine: false, width: axisWidth, tick: { fontSize: FONT } } as const;
  return (
    <div className={`flex w-full min-w-0 flex-col gap-1 ${className ?? ""}`}>
      {(lineAxisLabel || barAxisLabel) && (
        <div className="flex justify-between gap-2 text-xs text-sem-text-muted">
          <span className="truncate">{lineAxisLabel}</span>
          <span className="truncate">{barAxisLabel}</span>
        </div>
      )}
      <ChartContainer config={config} className="aspect-auto w-full" style={{ height }}>
        <ComposedChart data={rows} margin={{ left: 0, right: dots.some((d) => d.label) ? DOT_PAD : 0, top: 8, bottom: 0 }}>
          <XAxis
            dataKey="_x"
            type="number"
            domain={[0, n]}
            ticks={xTicks}
            interval={0}
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            tick={{ fontSize: FONT }}
            tickFormatter={(v) => xFormatter(Number(v))}
          />
          <YAxis yAxisId="l" {...axis} domain={[lineTicks[0]!, lineTicks.at(-1)!]} ticks={lineTicks} interval={0} tickFormatter={lineFormatter} />
          {bars.length > 0 && <YAxis yAxisId="r" orientation="right" {...axis} domain={[0, barTicks.at(-1)!]} ticks={barTicks} interval={0} tickFormatter={barFormatter} />}
          <CartesianGrid yAxisId="l" vertical={false} stroke="var(--sem-border)" strokeOpacity={0.7} />
          <ChartTooltip
            cursor={{ stroke: "var(--sem-text-muted)", strokeOpacity: 0.5 }}
            content={
              <ChartTooltipContent
                labelFormatter={(_, p) => {
                  const row = p?.[0]?.payload as Row | undefined;
                  return row && tipLabel ? tipLabel(row) : "";
                }}
                formatter={(v, name, item) => (
                  <span className="flex w-full items-center gap-2">
                    <span aria-hidden className="size-2 shrink-0 rounded-[2px]" style={{ background: item.color }} />
                    <span className="flex-1 text-sem-text-muted">{label(String(name))}</span>
                    <span className="font-mono text-sem-text tabular-nums">{tipValue ? tipValue(String(name), Number(v), item.payload as Row) : String(v)}</span>
                  </span>
                )}
              />
            }
          />
          {cBars.map((s) => (
            <Bar key={s.key} yAxisId="r" dataKey={s.key} fill={`var(--color-${s.key})`} fillOpacity={BAR_OPACITY} radius={[3, 3, 0, 0]} maxBarSize={24} isAnimationActive={false} />
          ))}
          {cLines.map((s) => (
            <Line
              key={s.key}
              yAxisId="l"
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
              yAxisId="l"
              y={limit.value}
              stroke={LIMIT_COLOR}
              strokeDasharray={DASH}
              label={{ value: limit.label, position: "insideTopLeft", fontSize: FONT, fill: "var(--sem-text-muted)" }}
            />
          )}
          {refs.map((r) => (
            <ReferenceLine
              key={`${r.label}-${r.value}`}
              yAxisId="l"
              y={r.value}
              stroke={r.color ?? REF_COLOR}
              strokeDasharray={DASH}
              label={{ value: r.label, position: r.value <= dataMin ? "insideTopLeft" : "insideBottomLeft", fontSize: FONT, fill: "var(--sem-text-muted)" }}
            />
          ))}
          {dots.map((d) => (
            <ReferenceDot
              key={`${d.at}-${d.value}`}
              yAxisId="l"
              x={d.at + HALF}
              y={d.value}
              r={DOT_R}
              fill={d.color ?? "var(--sem-text)"}
              stroke="var(--sem-card)"
              strokeWidth={2}
              label={d.label ? { value: d.label, position: "top", fontSize: FONT, fill: "var(--sem-text)" } : undefined}
            />
          ))}
        </ComposedChart>
      </ChartContainer>
      {legend && <KitComboLegend bars={bars} lines={lines} limit={limit?.label} refs={refs} />}
    </div>
  );
}

const SPARK_FILL = 0.3;
const SPARK_STROKE = 1.75;
const SPARK_DOT_R = 3;
// 读数竖线用线的颜色加虚线: 迷你图很矮, 淡了看不出落在哪个点
const SPARK_CURSOR_W = 1.5;
const SPARK_CURSOR_DASH = "3 2";
// 迷你图只有 36 高: 提示浮在曲线上方 (同安卓气泡与微信支付账单), 不盖住下面的数值行; 横向跟着鼠标
const SPARK_ESCAPE = { x: false, y: true } as const;
const SPARK_TIP_LIFT = 56;

/**
 * 迷你走势 + 读数 (对齐安卓 MiniSpark 的 tip): 外观同 HX-UI Sparkline (无轴, 淡填充), 鼠标悬停出线色虚竖线, 最近的点与 KitCombo 同款提示 (浮在曲线上方);
 * shape 是画图用的值 (如 sparkShape 抬过底的), values 是真值, 提示里的数按真值写; 没给 tipLabel / tipValue 时写第几个点与原数。
 */
export function KitSpark({
  values,
  shape = values,
  color = TONE.primary,
  height = 36,
  tipLabel = (i) => `第 ${i + 1} 个点`,
  tipValue = (v) => String(v),
}: {
  values: number[];
  shape?: number[];
  color?: string;
  height?: number;
  tipLabel?: (i: number) => string;
  tipValue?: (v: number, i: number) => string;
}) {
  const id = useId().replace(/:/g, "");
  const data = values.map((v, i) => ({ i, v, s: shape[i] ?? v }));
  const config: ChartConfig = { s: { label: "", color } };
  return (
    <ChartContainer config={config} className="aspect-auto w-full" style={{ height }}>
      <AreaChart data={data} margin={{ top: 2, bottom: 2, left: 0, right: 0 }}>
        <defs>
          <linearGradient id={`ks-${id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={SPARK_FILL} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        <ChartTooltip
          allowEscapeViewBox={SPARK_ESCAPE}
          position={{ y: -SPARK_TIP_LIFT }}
          cursor={{ stroke: color, strokeWidth: SPARK_CURSOR_W, strokeDasharray: SPARK_CURSOR_DASH }}
          content={
            <ChartTooltipContent
              hideIndicator
              labelFormatter={(_, p) => {
                const i = (p?.[0]?.payload as { i?: number } | undefined)?.i;
                return i === undefined ? "" : tipLabel(i);
              }}
              formatter={(_, __, item) => {
                const r = item.payload as { i: number; v: number };
                return <span className="font-mono text-sem-text tabular-nums">{tipValue(r.v, r.i)}</span>;
              }}
            />
          }
        />
        <Area dataKey="s" type="monotone" stroke={color} strokeWidth={SPARK_STROKE} fill={`url(#ks-${id})`} activeDot={{ r: SPARK_DOT_R, fill: color, stroke: "var(--sem-card)" }} isAnimationActive={false} />
      </AreaChart>
    </ChartContainer>
  );
}
