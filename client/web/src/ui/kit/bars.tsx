import { KIT_DOT, TONE, type KitTone } from "./tone";
import { KitQuiet } from "./states";

// 柱状图 (#1259, 与安卓 KitBars 同名同义): 一个系列时高亮一格 (默认最后一格) 别的变淡, 可带均值虚线;
// 多个系列堆叠带图例 (每项带合计); 横轴只标头, 中, 尾三格。柱是普通块, 不引图表库
const H = 112;
const DIM = 0.38;

export type KitBarSeries = { label: string; values: number[]; tone?: KitTone };

const colorOf = (t?: KitTone) => (!t || t === "default" ? TONE.primary : KIT_DOT[t]);
const fmt = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));

export function KitBars({ labels, series, title, value, note, avg, focus, empty }: { labels: string[]; series: KitBarSeries[]; title?: string; value?: string; note?: string; avg?: number; focus?: number; empty?: string }) {
  const totals = labels.map((_, i) => series.reduce((n, s) => n + (s.values[i] ?? 0), 0));
  if (!labels.length || !series.length) return <KitQuiet>{empty ?? "这段时间没有数据"}</KitQuiet>;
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
            <span className="absolute -top-4 right-0 text-[11px] text-sem-text-muted tabular-nums">均 {fmt(avg)}</span>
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
