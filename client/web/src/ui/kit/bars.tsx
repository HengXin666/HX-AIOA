import { KIT_DOT, TONE, type KitTone } from "./tone";
import { KitQuiet } from "./states";
import { KitCombo } from "./chart";

// 柱状图 (#1259, 与安卓 KitBars 同名同义): 一个系列时高亮一格 (默认最后一格) 别的变淡, 可带均值虚线;
// 多个系列堆叠带图例 (每项带合计); 横轴只标头, 中, 尾三格。柱是普通块, 不引图表库
const H = 112;
const DIM = 0.38;

export type KitBarSeries = { label: string; values: number[]; tone?: KitTone };

const colorOf = (t?: KitTone) => (!t || t === "default" ? TONE.primary : KIT_DOT[t]);
const fmt = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));

const COMBO_H = 200;
const LINE_KEY = "line";

/** 双轴 (#1300): 柱 (右轴) + 一条线 (左轴), 量级不同也都看得清; 悬停看这一格各系列的数。 */
function BarsWithLine({ labels, series, line }: { labels: string[]; series: KitBarSeries[]; line: KitBarSeries }) {
  const data = labels.map((l, i) => ({ x: l, [LINE_KEY]: line.values[i] ?? 0, ...Object.fromEntries(series.map((s, k) => [`s${k}`, s.values[i] ?? 0])) }));
  const tick = [0, Math.floor(labels.length / 2), labels.length - 1];
  return (
    <KitCombo
      data={data}
      bars={series.map((s, k) => ({ key: `s${k}`, label: s.label, color: colorOf(s.tone) }))}
      lines={[{ key: LINE_KEY, label: line.label, color: colorOf(line.tone) }]}
      ticks={tick}
      xFormatter={(e) => labels[Math.min(e, labels.length - 1)] ?? ""}
      tipLabel={(r) => String(r.x)}
      lineAxisLabel={line.label}
      barAxisLabel={series.map((s) => s.label).join(" / ")}
      height={COMBO_H}
    />
  );
}

// avgLabel: 虚线的名字, 默认 "均"; 别的参考值 (如 CF 按接口的满载, #1504) 换掉它
export function KitBars({ labels, series, line, title, value, note, avg, avgLabel = "均", focus, empty }: { labels: string[]; series: KitBarSeries[]; line?: KitBarSeries; title?: string; value?: string; note?: string; avg?: number; avgLabel?: string; focus?: number; empty?: string }) {
  const totals = labels.map((_, i) => series.reduce((n, s) => n + (s.values[i] ?? 0), 0));
  if (!labels.length || !series.length) return <KitQuiet>{empty ?? "这段时间没有数据"}</KitQuiet>;
  if (line)
    return (
      <div data-kit="bars" className="flex flex-col gap-2">
        {(title || value) && (
          <div className="flex items-baseline justify-between gap-2">
            {title && <span className="text-sm font-medium text-sem-text">{title}</span>}
            {value && <span className="text-sm font-semibold tabular-nums text-sem-text">{value}</span>}
          </div>
        )}
        <BarsWithLine labels={labels} series={series} line={line} />
        {note && <p className="text-xs text-sem-text-muted">{note}</p>}
      </div>
    );
  const max = Math.max(1, avg ?? 0, ...totals);
  const one = series.length === 1;
  const hi = focus ?? labels.length - 1;
  const tick = new Set([0, Math.floor((labels.length - 1) / 2), labels.length - 1]);
  return (
    <div data-kit="bars" className="flex flex-col gap-2">
      {(title || value) && (
        <div className="flex items-baseline justify-between gap-2">
          {title && <span className="text-sm font-medium text-sem-text">{title}</span>}
          {value && <span className="text-sm font-semibold tabular-nums text-sem-text">{value}</span>}
        </div>
      )}
      <div className="relative flex items-end gap-1" style={{ height: H }}>
        {labels.map((l, i) => (
          <div key={i} title={`${l}: ${series.map((s) => (one ? "" : `${s.label} `) + fmt(s.values[i] ?? 0)).join(", ")}`} className="flex h-full min-w-0 flex-1 flex-col-reverse" style={{ opacity: one && hi >= 0 && i !== hi ? DIM : 1 }}>
            {series.map((s, k) => {
              const v = s.values[i] ?? 0;
              return v > 0 ? <span key={k} className={k === series.length - 1 || one ? "rounded-t-[3px]" : ""} style={{ height: `${(v / max) * 100}%`, background: colorOf(s.tone) }} /> : null;
            })}
            {totals[i] === 0 && <span className="h-0.5 rounded-full bg-sem-border" />}
          </div>
        ))}
        {avg !== undefined && avg > 0 && (
          <span aria-hidden className="pointer-events-none absolute inset-x-0 border-t border-dashed border-sem-text-muted" style={{ bottom: `${(avg / max) * 100}%` }}>
            <span className="absolute -top-4 right-0 text-[11px] text-sem-text-muted tabular-nums">{avgLabel} {fmt(avg)}</span>
          </span>
        )}
      </div>
      <div className="flex gap-1 text-[11px] text-sem-text-muted tabular-nums">
        {labels.map((l, i) => (
          <span key={i} className={`min-w-0 flex-1 ${i === labels.length - 1 ? "text-right" : i === 0 ? "" : "text-center"} ${tick.has(i) ? "" : "invisible"} whitespace-nowrap`}>
            {l}
          </span>
        ))}
      </div>
      {!one && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-sem-text-muted">
          {series.map((s) => (
            <span key={s.label} className="inline-flex items-center gap-1.5">
              <span aria-hidden className="size-2.5 rounded-[2px]" style={{ background: colorOf(s.tone) }} />
              {s.label} <span className="tabular-nums text-sem-text">{fmt(s.values.reduce((a, b) => a + b, 0))}</span>
            </span>
          ))}
        </div>
      )}
      {note && <p className="text-xs text-sem-text-muted">{note}</p>}
    </div>
  );
}
