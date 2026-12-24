import { FLOW_RAIL_MAX, flowEdges, flowRail, type FlowRailRow, type FlowSeg } from "@hx-aioa/protocol";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ACCENT, ACCENT_SOFT, FlowDot, FlowMeta, RAIL, type KitFlowItem } from "./flow-parts";

// 依赖流的列表看法 (#1104): NextTodo docs/ui.md "轨道", 勾选圈就是轨道上的节点, 列宽 24, 从可做出发的线主色 65%
const LANE = 24;
const PAD = 16;
const DOT_R = 11;
const ROW_MIN = 64;
const HOT_OPACITY = 0.65;

const laneX = (l: number) => PAD + DOT_R + l * LANE;

function segPath(g: FlowSeg, col: number, h: number): string {
  const cy = h / 2;
  const xl = laneX(g.lane);
  const xc = laneX(col);
  if (g.k === "pass") return `M${xl} 0V${h}`;
  if (g.k === "in") return g.lane === col ? `M${xc} 0V${cy}` : `M${xl} 0C${xl} ${cy * 0.75} ${xc} ${cy * 0.35} ${xc} ${cy}`;
  return g.lane === col ? `M${xc} ${cy}V${h}` : `M${xc} ${cy}C${xc} ${cy + (h - cy) * 0.65} ${xl} ${cy + (h - cy) * 0.25} ${xl} ${h}`;
}

/** 一行的高度随标题折行变, 线按圆圈实际位置画。 */
function useHeight() {
  const ref = useRef<HTMLDivElement>(null);
  const [h, setH] = useState(ROW_MIN);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setH(el.offsetHeight));
    ro.observe(el);
    setH(el.offsetHeight);
    return () => ro.disconnect();
  }, []);
  return [ref, h] as const;
}

function Row({ it, rail, width, last, flash, onCheck, onOpen, checkLabel }: { it: KitFlowItem; rail: FlowRailRow; width: number; last: boolean; flash: boolean; onCheck?: () => void; onOpen?: () => void; checkLabel: string }) {
  const [ref, h] = useHeight();
  const quiet = it.state === "wait" || it.state === "hold";
  const ended = it.state === "done" || it.state === "drop";
  return (
    <div ref={ref} data-kit="flow-row" className="relative flex items-stretch transition-colors duration-700" style={{ minHeight: ROW_MIN, background: flash ? ACCENT_SOFT : undefined }}>
      <svg aria-hidden width={width} height={h} className="absolute top-0 left-0 overflow-visible">
        {rail.segs.map((g, i) => (
          <path key={i} d={segPath(g, rail.col, h)} fill="none" stroke={g.hot ? ACCENT : RAIL} strokeOpacity={g.hot ? HOT_OPACITY : 1} strokeWidth={2} />
        ))}
        <FlowDot state={it.state} cx={laneX(rail.col)} cy={h / 2} r={DOT_R} ring={it.ring} />
      </svg>
      {onCheck && (
        <button type="button" aria-label={`${checkLabel}: ${it.title}`} title={checkLabel} onClick={onCheck} className="absolute size-11 cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-sem-accent" style={{ left: laneX(rail.col) - 22, top: h / 2 - 22 }} />
      )}
      <div
        role={onOpen ? "button" : undefined}
        tabIndex={onOpen ? 0 : undefined}
        onClick={onOpen}
        onKeyDown={onOpen && ((e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onOpen()))}
        className={`flex min-w-0 flex-1 flex-col justify-center gap-0.5 py-2.5 pr-4 ${last ? "" : "border-b-[0.5px] border-sem-border"} ${onOpen ? "cursor-pointer outline-none hover:bg-sem-muted focus-visible:bg-sem-muted" : ""}`}
        style={{ marginLeft: width }}
      >
        <span className={`line-clamp-2 text-base ${quiet ? "text-sem-text-muted" : "text-sem-text"} ${ended ? "text-sem-text-muted line-through" : ""}`}>{it.title}</span>
        <FlowMeta it={it} />
      </div>
    </div>
  );
}

/** 轨道列表: 行序照给的顺序, 列数超过上限时圆圈排成一列不画线, 顶上一行说明, 点了换关系图。 */
export function FlowList({ items, flash, onCheck, onOpen, checkLabel, onGraph }: { items: KitFlowItem[]; flash: Set<string>; onCheck?: (id: string) => void; onOpen?: (id: string) => void; checkLabel: string; onGraph?: () => void }) {
  const shown = useMemo(() => items.filter((i) => !i.place), [items]);
  const rail = useMemo(() => flowRail(shown, flowEdges(shown, false)), [shown]);
  const flat = rail.cols > FLOW_RAIL_MAX.desk;
  const rows = flat ? rail.rows.map((r) => ({ ...r, col: 0, segs: [] })) : rail.rows;
  const width = PAD + DOT_R * 2 + Math.max(0, (flat ? 1 : rail.cols) - 1) * LANE + PAD;
  return (
    <div data-kit="flow-list" className="overflow-hidden rounded-[14px] bg-sem-card">
      {flat && (
        <button type="button" onClick={onGraph} disabled={!onGraph} className="w-full cursor-pointer px-4 py-2.5 text-left text-[13px] text-sem-text-muted hover:text-sem-accent">
          依赖较多, 列表中不显示连线{onGraph ? ", 点此看关系图" : ""}
        </button>
      )}
      {shown.map((it, i) => (
        <Row key={it.id} it={it} rail={rows[i]!} width={width} last={i === shown.length - 1} flash={flash.has(it.id)} onCheck={onCheck && (() => onCheck(it.id))} onOpen={onOpen && (() => onOpen(it.id))} checkLabel={checkLabel} />
      ))}
    </div>
  );
}
