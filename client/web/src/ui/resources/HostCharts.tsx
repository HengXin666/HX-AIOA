import { FIELD_CPU, FIELD_DISK, FIELD_LOAD, FIELD_MEM, FIELD_RX, FIELD_TEMP, FIELD_TX, type HostCard } from "@hx-aioa/protocol";
import { AreaTrend } from "@hx/ui/data";
import { Cpu, Gauge, HardDrive, LineChart, MemoryStick, Network, Thermometer } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { LOCALE } from "../../core/constants";
import { KIT_DOT, KitBlock, KitQuiet, KitSegment, TONE } from "../kit";
import { DASH, HOST_POINT, RANGE_LABEL, sliceRange, spanOf, TEMP_HOT, TREND_RANGES, trendOf, unreportedOf, USAGE_HOT, USAGE_WARN, type AlertField, type TrendRange } from "./host-model";
import { rate, useHostValues } from "./ProbeCard";

// 主机详情的走势 (切点 ui.res.hosts.trends): 1 小时 / 6 小时 / 24 小时 切同一份缓冲 (探针 watch 时推来的最近 1440 个一分钟点 + 之后的实时点, 不另取),
// 六张图 CPU / 内存 / 磁盘 / 网速 (下行 + 上行) / 负载 / 温度 (没报温度就不画); 每格取峰值, 没数据的格断开不补;
// 占比图画 80 / 90 两条参考线, 负载画核数线, 温度画 85°C 线; 下面一行写探针没报的读数 (切点 ui.res.hosts.unreported)
const CHART_H = 180;
const HM = { hour: "2-digit", minute: "2-digit" } as const;
const MIN = 60_000;
const KIB = 1024;
const RANGES = Object.keys(TREND_RANGES) as TrendRange[];
// AreaTrend (HX-UI 2.29) 的绘图区: 上边距 8, 下边距 5 + X 轴 30, 左边 4 + Y 轴 48, 右边 8; 参考线按它叠在图上 (HX-UI 补上 refs 后换成它自己的)
const PLOT = { top: 8, bottom: 35, left: 52, right: 8 } as const;
const pct = (v: number) => `${v.toFixed(1)}%`;

// below: 标签写在线下面 (80 与 90 两条挨得近, 一上一下不叠)
type Ref = { value: number; label: string; color: string; below?: boolean };
type Series = { key: string; label: string; color: string; field: string };
// scaleOf: 按峰值换单位 (网速到 1 MB/s 起按 M/s 画, Y 轴刻度才是整数)
type Scale = { div: number; fmt: (v: number) => string };
type ChartDef = { id: string; focus?: AlertField; title: string; icon: ReactNode; series: Series[]; fmt: (v: number) => string; top: (peak: number) => number; refs: Ref[]; scaleOf?: (peak: number) => Scale };

const USAGE_REFS: Ref[] = [
  { value: USAGE_WARN, label: "80%", color: KIT_DOT.warning, below: true },
  { value: USAGE_HOT, label: "90%", color: KIT_DOT.danger },
];
const up10 = (v: number) => Math.max(10, Math.ceil(v / 10) * 10);

function chartsOf(cores: number | undefined, hasTemp: boolean): ChartDef[] {
  const loadRef = cores ? [{ value: cores, label: `${cores} 核`, color: KIT_DOT.warning }] : [];
  const defs: ChartDef[] = [
    { id: "cpu", focus: "cpu", title: "CPU", icon: <Cpu />, series: [{ key: "cpu", label: "CPU", color: TONE.teal, field: FIELD_CPU }], fmt: pct, top: () => 100, refs: USAGE_REFS },
    { id: "mem", focus: "mem", title: "内存", icon: <MemoryStick />, series: [{ key: "mem", label: "内存", color: TONE.amber, field: FIELD_MEM }], fmt: pct, top: () => 100, refs: USAGE_REFS },
    { id: "disk", focus: "disk", title: "磁盘", icon: <HardDrive />, series: [{ key: "disk", label: "磁盘", color: TONE.accent, field: FIELD_DISK }], fmt: pct, top: () => 100, refs: USAGE_REFS },
    {
      id: "net",
      title: "网速",
      icon: <Network />,
      series: [
        { key: "rx", label: "下行", color: TONE.teal, field: FIELD_RX },
        { key: "tx", label: "上行", color: TONE.primary, field: FIELD_TX },
      ],
      fmt: (v) => rate(v),
      top: (p) => niceTop(p),
      refs: [],
      scaleOf: (p) => (p >= KIB ? { div: KIB, fmt: (v) => `${v.toFixed(1)}M/s` } : { div: 1, fmt: (v) => `${v.toFixed(1)}K/s` }),
    },
    { id: "load", title: "负载", icon: <Gauge />, series: [{ key: "load", label: "负载", color: TONE.green, field: FIELD_LOAD }], fmt: (v) => v.toFixed(2), top: (p) => niceTop(Math.max(p, (cores ?? 0) * 1.2)), refs: loadRef },
  ];
  if (hasTemp)
    defs.push({ id: "temp", focus: "temp", title: "温度", icon: <Thermometer />, series: [{ key: "temp", label: "温度", color: TONE.danger, field: FIELD_TEMP }], fmt: (v) => `${v.toFixed(1)}°C`, top: (p) => up10(Math.max(100, p)), refs: [{ value: TEMP_HOT, label: `${TEMP_HOT}°C`, color: KIT_DOT.danger }] });
  return defs;
}

/** 不是占比的图的上限: 取 2 / 4 / 8 / 12 / 16 / 20 × 10^k 里刚好盖住峰值的 (四等分后刻度都是整数), 参考线才算得出位置 */
const TOPS = [2, 4, 8, 12, 16, 20];
function niceTop(peak: number): number {
  if (!(peak > 0)) return 1;
  const mag = 10 ** Math.floor(Math.log10(peak));
  for (const m of [mag / 10, mag]) for (const t of TOPS) if (t * m >= peak) return t * m;
  return 20 * mag;
}

const spanText = (ms: number) => (ms >= 90 * MIN ? `${Math.round(ms / (60 * MIN))} 小时` : `${Math.max(1, Math.round(ms / MIN))} 分钟`);

export function HostCharts({ h, online, focus }: { h: HostCard; online: boolean; focus?: AlertField }) {
  const { buf } = useHostValues(h);
  const [range, setRange] = useState<TrendRange>("24h");
  const rangeMs = TREND_RANGES[range];
  const hasTemp = buf.values(FIELD_TEMP).some(Number.isFinite) || h.last?.values?.[FIELD_TEMP] !== undefined;
  const span = spanOf(buf.ts, buf.values(FIELD_CPU));
  const ready = trendOf(buf.values(FIELD_CPU)) !== null;
  const short = ready && span < rangeMs - 2 * MIN;
  const hint = !ready ? undefined : short ? `探针只给了最近 ${spanText(span)}, 更早的没有数据` : `最近 ${RANGE_LABEL[range]} · 每格取峰值`;
  const missing = unreportedOf(hasTemp);
  return (
    <div data-point={HOST_POINT.trends} className="flex flex-col gap-3">
      <KitBlock
        title="走势"
        icon={<LineChart />}
        hint={hint ?? (online ? "探针推来最近 24 小时的一分钟点, 几秒后出图" : "探针离线, 没有走势")}
        action={ready && <KitSegment<TrendRange> label="时间范围" options={RANGES.map((r) => ({ value: r, label: r }))} value={range} onChange={setRange} />}
      >
        {ready ? (
          <div className="grid grid-cols-3 gap-x-6 gap-y-5">
            {chartsOf(h.info.cores, hasTemp).map((c) => (
              <Chart key={c.id} def={c} ts={buf.ts} valuesOf={(f) => buf.values(f)} rangeMs={rangeMs} focused={c.focus !== undefined && c.focus === focus} />
            ))}
          </div>
        ) : (
          <KitQuiet icon={<LineChart />}>{online ? "等探针推送, 几秒后出图" : "探针离线, 没有实时数据; 上线后打开这页, 探针会推来最近 24 小时"}</KitQuiet>
        )}
        <p className="pt-1 text-xs text-muted-foreground" data-point={HOST_POINT.unreported}>
          探针没报: {missing.join(" · ")} (这里不拿别的数凑)
        </p>
      </KitBlock>
    </div>
  );
}

function Chart({ def, ts, valuesOf, rangeMs, focused }: { def: ChartDef; ts: number[]; valuesOf: (f: string) => number[]; rangeMs: number; focused: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focused) box.current?.scrollIntoView({ block: "center" });
  }, [focused]);
  const raw = def.series.map((s) => ({ s, pts: sliceRange(ts, valuesOf(s.field), rangeMs) }));
  const rawPeak = Math.max(0, ...raw.flatMap(({ pts }) => pts.map((p) => p.v ?? 0)));
  const scale = def.scaleOf?.(rawPeak) ?? { div: 1, fmt: def.fmt };
  const cols = raw.map(({ s, pts }) => ({ s, pts: pts.map((p) => ({ t: p.t, v: p.v === null ? null : p.v / scale.div })) }));
  // 各系列同一终点同一格长, 按时刻合并成一行一格
  const rows = new Map<number, Record<string, number | string | null>>();
  for (const { s, pts } of cols)
    for (const p of pts) {
      const row = rows.get(p.t) ?? { t: new Date(p.t).toLocaleTimeString(LOCALE, HM) };
      row[s.key] = p.v === null ? null : Number(p.v.toFixed(2));
      rows.set(p.t, row);
    }
  const data = [...rows.entries()].sort(([a], [b]) => a - b).map(([, r]) => r);
  const sums = raw.map(({ s, pts }) => ({ s, sum: trendOf(pts.map((p) => p.v ?? Number.NaN)), now: valuesOf(s.field).filter(Number.isFinite).at(-1) }));
  const top = def.top(Math.max(rawPeak / scale.div, ...def.refs.map((r) => r.value)));
  const summary = sums
    // 现在 = 缓冲里最后一个真实读数 (格里取的是峰值, 不当现在用)
    .map(({ s, sum, now }) => (sum && now !== undefined ? `${def.series.length > 1 ? `${s.label} ` : "现在 "}${def.fmt(now)}${def.series.length > 1 ? "" : ` · 峰值 ${def.fmt(sum.peak)}`}` : `${s.label} ${DASH}`))
    .join(" · ");
  return (
    <section ref={box} className={`flex min-w-0 flex-col gap-1.5 rounded-lg p-2 ${focused ? "bg-muted/50 ring-2 ring-ring" : ""}`} aria-label={`${def.title} 走势`}>
      <div className="flex min-w-0 items-center gap-2">
        <span aria-hidden className="text-muted-foreground [&>svg]:size-3.5">
          {def.icon}
        </span>
        <h4 className="text-sm font-medium">{def.title}</h4>
        <span className="ml-auto min-w-0 truncate text-xs text-muted-foreground tabular-nums">{summary}</span>
      </div>
      {data.length >= 2 ? (
        <div className="relative">
          <AreaTrend data={data} x="t" series={def.series.map(({ key, label, color }) => ({ key, label, color }))} domain={[0, top]} height={CHART_H} valueFormatter={scale.fmt} />
          {def.refs
            .filter((r) => r.value <= top)
            .map((r) => (
              <RefLine key={r.label} r={r} top={top} />
            ))}
        </div>
      ) : (
        <div className="grid place-items-center text-xs text-muted-foreground" style={{ height: CHART_H }}>
          探针没报这一项
        </div>
      )}
      {def.series.length > 1 && (
        <div className="flex items-center gap-4 text-xs text-muted-foreground">
          {def.series.map((s) => (
            <span key={s.key} className="inline-flex items-center gap-1.5">
              <span aria-hidden className="w-3.5 border-t-2" style={{ borderColor: s.color }} />
              {s.label}
            </span>
          ))}
        </div>
      )}
    </section>
  );
}

/** 一条虚线参考线, 叠在 AreaTrend 的绘图区上 (按 PLOT 的边距与 0 到 top 的 Y 轴算位置) */
function RefLine({ r, top }: { r: Ref; top: number }) {
  const y = `calc(${PLOT.top}px + (100% - ${PLOT.top + PLOT.bottom}px) * ${1 - r.value / top})`;
  return (
    <div aria-hidden className="pointer-events-none absolute" style={{ top: y, left: PLOT.left, right: PLOT.right }}>
      <div className="border-t border-dashed opacity-80" style={{ borderColor: r.color }} />
      <span className={`absolute right-0 rounded px-1 text-[10px] leading-4 tabular-nums ${r.below ? "top-0" : "-top-4"}`} style={{ color: r.color }}>
        {r.label}
      </span>
    </div>
  );
}
