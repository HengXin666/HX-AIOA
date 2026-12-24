import { HEAT_LEVELS, HEAT_ROWS, heatLevel, heatPad } from "@hx-aioa/protocol";
import { useEffect, useRef } from "react";
import { KIT_DOT, TONE, tint, type KitTone } from "./tone";
import { KitQuiet } from "./states";

// 热力格 (#1196, 与安卓 KitHeat 同名同义): 一天一格, 一周一列周一在上, 按当段最大值分 4 档 (协议 heatLevel), 高亮一格 (默认最后一格, 如今天);
// 格子是普通块, 不引图表库; 少于 30 周时铺满宽度 (最大 CELL_MAX 一格), 一整年按固定格宽横向滚动并滚到最近
const CELL_MAX = 18;
const CELL_FIXED = 12;
const GAP = 3;
const WIDE_WEEKS = 30;
const DAY_MS = 86_400_000;
// 档位到颜色深浅 (0 档是边框色的淡底)
const PCT = [0, 30, 52, 76, 100];

const colorOf = (t?: KitTone) => (!t || t === "default" ? TONE.green : KIT_DOT[t]);
const dateAt = (start: string, i: number) => new Date(Date.parse(`${start}T00:00:00Z`) + i * DAY_MS).toISOString().slice(0, 10);

export function KitHeat({ start, values, title, value, note, unit, tone, focus, empty }: { start: string; values: number[]; title?: string; value?: string; note?: string; unit?: string; tone?: KitTone; focus?: number; empty?: string }) {
  const scroll = useRef<HTMLDivElement>(null);
  const pad = heatPad(start);
  const weeks = Math.ceil((pad + values.length) / HEAT_ROWS);
  const wide = weeks > WIDE_WEEKS;
  useEffect(() => {
    if (wide && scroll.current) scroll.current.scrollLeft = scroll.current.scrollWidth;
  }, [wide, weeks]);
  if (!values.length) return <KitQuiet>{empty ?? "这段时间没有数据"}</KitQuiet>;
  const max = Math.max(0, ...values);
  const hi = focus ?? values.length - 1;
  const color = colorOf(tone);
  const cells = [...Array.from({ length: pad }, () => -1), ...values.map((_, i) => i)];
  const fill = (lv: number) => (lv === 0 ? "var(--sem-border)" : tint(color, PCT[lv]));
  return (
    <div data-kit="heat" className="flex flex-col gap-2">
      {(title || value) && (
        <div className="flex items-baseline justify-between gap-2">
          {title && <span className="text-sm font-medium text-sem-text">{title}</span>}
          {value && <span className="text-sm font-semibold tabular-nums text-sem-text">{value}</span>}
        </div>
      )}
      <div ref={scroll} className={wide ? "overflow-x-auto" : ""}>
        <div
          className="grid grid-flow-col"
          style={{
            gridTemplateRows: `repeat(${HEAT_ROWS}, minmax(0, 1fr))`,
            gap: GAP,
            ...(wide ? { width: weeks * (CELL_FIXED + GAP) } : { maxWidth: weeks * (CELL_MAX + GAP) }),
          }}
        >
          {cells.map((i, k) =>
            i < 0 ? (
              <span key={k} aria-hidden />
            ) : (
              <span
                key={k}
                title={`${dateAt(start, i)}: ${values[i]}${unit ? ` ${unit}` : ""}`}
                className="aspect-square rounded-[3px]"
                style={{ background: fill(heatLevel(values[i]!, max)), outline: i === hi ? `1.5px solid ${color}` : undefined, outlineOffset: 1 }}
              />
            ),
          )}
        </div>
      </div>
      {/* 图例靠右一行, 说明在下面可换行 (同安卓 KitHeat) */}
      <div className="flex justify-end text-xs text-sem-text-muted">
        <span className="inline-flex shrink-0 items-center gap-1">
          少
          {Array.from({ length: HEAT_LEVELS + 1 }, (_, lv) => (
            <span key={lv} aria-hidden className="size-2.5 rounded-[2px]" style={{ background: fill(lv) }} />
          ))}
          多
        </span>
      </div>
      {note && <p className="text-xs text-sem-text-muted">{note}</p>}
    </div>
  );
}
