import { Progress } from "@hx/ui/ui/progress";
import { Card } from "@hx/ui/ui/card";
import { KIT_BAR, KIT_DOT, KIT_TEXT, type KitTone } from "./tone.gen";

// 计量条 (插件界面 1.13 meter, 与安卓 KitMeter 同名): 0 到 max 的占用 (额度, 磁盘); 单段是 HX-UI Progress, 分段时一条里按段铺语气色, 下面一排图例
const PERCENT = 100;
const SEG_TONE: KitTone = "primary";

export type KitMeterSegment = { value: number; tone?: KitTone; label?: string };

const pct = (v: number, max: number) => Math.max(0, Math.min(PERCENT, (v / max) * PERCENT));
const fmt = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));

/** 计量: 标签 + 右侧读数 (百分比, max 不是 100 时写 v / max), 一条, 分段时一排图例; plain 时不自带卡片。 */
export function KitMeter({ value, max = PERCENT, label, tone = "default", segments, plain }: { value: number; max?: number; label?: string; tone?: KitTone; segments?: KitMeterSegment[]; plain?: boolean }) {
  const used = segments ? segments.reduce((a, s) => a + s.value, 0) : value;
  const read = max === PERCENT ? `${fmt(used)}%` : `${fmt(used)} / ${fmt(max)}`;
  const body = (
    <div data-kit="meter" className="flex min-w-0 flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <span className="truncate text-xs text-sem-text-muted">{label}</span>
        <span className={`text-sm font-medium tabular-nums ${KIT_TEXT[tone] || "text-sem-text"}`}>{read}</span>
      </div>
      {segments ? (
        <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={used} className="flex h-2 w-full gap-0.5 overflow-hidden rounded-full bg-sem-muted">
          {segments.map((s, i) => (
            <span key={`${s.label ?? ""}-${i}`} className="h-full first:rounded-l-full" style={{ width: `${pct(s.value, max)}%`, background: KIT_DOT[s.tone ?? SEG_TONE] }} />
          ))}
        </div>
      ) : (
        <Progress value={pct(value, max)} size="sm" tone={KIT_BAR[tone]} aria-label={label} />
      )}
      {segments && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-sem-text-muted">
          {segments.map((s, i) => (
            <span key={`${s.label ?? ""}-${i}`} className="flex items-center gap-1.5 tabular-nums">
              <span aria-hidden className="size-1.5 rounded-full" style={{ background: KIT_DOT[s.tone ?? SEG_TONE] }} />
              {s.label}
              <span className="text-sem-text">{max === PERCENT ? `${fmt(s.value)}%` : fmt(s.value)}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
  return plain ? body : <Card className="h-full min-w-0 justify-center gap-0 px-4 py-4">{body}</Card>;
}
