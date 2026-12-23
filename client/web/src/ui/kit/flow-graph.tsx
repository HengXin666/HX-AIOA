import { FLOW_GRAPH_DESK, flowChain, flowCycle, flowEdges, flowGraph, type DepEdge } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Link2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type WheelEvent as RWheelEvent } from "react";
import { kitToast } from "./feedback";
import { ACCENT, ACCENT_SOFT, FlowMeta, OUTLINE, type KitFlowItem } from "./flow-parts";

// 依赖流的关系图看法 (#1104): NextTodo docs/ui/graph.md; 电脑从左到右分层, 节点 184 x 60, 圆角 14, 网点画布随平移缩放
const K_MIN = 0.35;
const K_MAX = 2.5;
const DIM = 0.28;
const DRAG_PX = 4;
const DOT_GAP = 20;
const MARGIN = 48;
const HEIGHT = 520;
const ARROW = 6;

type View = { x: number; y: number; k: number };

/** 折线点连成平滑曲线: 每段水平出, 水平进 (电脑从左到右)。 */
function curve(pts: [number, number][]): string {
  let d = `M${pts[0]![0]} ${pts[0]![1]}`;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1]!;
    const [bx, by] = pts[i]!;
    const mx = (ax + bx) / 2;
    d += `C${mx} ${ay} ${mx} ${by} ${bx} ${by}`;
  }
  return d;
}

const clampK = (k: number) => Math.min(K_MAX, Math.max(K_MIN, k));
const titleOf = (items: KitFlowItem[], id: string) => items.find((i) => i.id === id)?.title ?? id;

export type FlowGraphProps = { items: KitFlowItem[]; flash: Set<string>; onLink?: (from: string, to: string) => void; onUnlink?: (e: DepEdge) => void };

export function FlowGraph({ items, flash, onLink, onUnlink }: FlowGraphProps) {
  const edges = useMemo(() => flowEdges(items, true), [items]);
  const g = useMemo(() => flowGraph(items, edges, FLOW_GRAPH_DESK), [items, edges]);
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ x: MARGIN, y: MARGIN, k: 1 });
  const [sel, setSel] = useState<string | null>(null);
  const [linking, setLinking] = useState(false);
  const [pre, setPre] = useState<string | null>(null);
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null);
  const moved = useRef(false);

  // 打开时把整张图放进画布中间, 放不下就缩小 (不小于下限)
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const w = el.clientWidth;
    const k = clampK(Math.min(1, (w - MARGIN * 2) / Math.max(1, g.width), (HEIGHT - MARGIN * 2) / Math.max(1, g.height)));
    setView({ k, x: (w - g.width * k) / 2, y: (HEIGHT - g.height * k) / 2 });
  }, [g.width, g.height]);

  useEffect(() => {
    if (!linking) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && (setLinking(false), setPre(null));
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [linking]);

  const chain = useMemo(() => (sel && !linking ? flowChain(edges, sel) : null), [sel, linking, edges]);
  const down = (e: RPointerEvent) => {
    drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false };
    moved.current = false;
  };
  const move = (e: RPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < DRAG_PX) return;
    d.moved = moved.current = true;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    setView((v) => ({ ...v, x: d.vx + dx, y: d.vy + dy }));
  };
  const up = () => void (drag.current = null);
  // 触控板双指滑动平移, 捏合或 Ctrl + 滚轮缩放 (以指针为中心)
  const wheel = (e: RWheelEvent) => {
    const r = box.current!.getBoundingClientRect();
    if (e.ctrlKey || e.metaKey) {
      const px = e.clientX - r.left;
      const py = e.clientY - r.top;
      setView((v) => {
        const k = clampK(v.k * Math.exp(-e.deltaY / 200));
        return { k, x: px - ((px - v.x) * k) / v.k, y: py - ((py - v.y) * k) / v.k };
      });
    } else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
  };
  const tapNode = (id: string) => {
    if (moved.current) return;
    if (!linking) return setSel((s) => (s === id ? null : id));
    if (!pre) return setPre(id);
    if (pre === id) return setPre(null);
    const ring = flowCycle(items, pre, id);
    if (ring) kitToast.error(`会连成环: ${[...ring, ring[0]!].map((x) => titleOf(items, x)).join(" → ")}`);
    else onLink?.(pre, id);
    setPre(null);
  };
  const tip = !linking ? null : pre ? `选择后续事项 (前置: ${titleOf(items, pre)}), 再点它取消` : "选择前置事项";
  const dots = { backgroundImage: `radial-gradient(circle, ${OUTLINE} 1px, transparent 1.2px)`, backgroundSize: `${DOT_GAP * view.k}px ${DOT_GAP * view.k}px`, backgroundPosition: `${view.x}px ${view.y}px`, opacity: 1 };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex min-h-8 items-center justify-between gap-2">
        <span className="text-[13px] text-sem-text-muted">{tip ?? "拖动平移, 捏合或 Ctrl + 滚轮缩放; 点事项亮出前后链"}</span>
        {onLink && (
          <Button size="sm" variant={linking ? "default" : "outline"} onClick={() => (setLinking((l) => !l), setPre(null), setSel(null))}>
            <Link2 className="size-3.5" />
            {linking ? "完成" : "连线"}
          </Button>
        )}
      </div>
      <div
        ref={box}
        data-kit="flow-graph"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onWheel={wheel}
        onClick={() => !moved.current && !linking && setSel(null)}
        className="relative cursor-grab touch-none overflow-hidden rounded-[14px] border border-sem-border bg-sem-background active:cursor-grabbing"
        style={{ height: HEIGHT }}
      >
        <div aria-hidden className="absolute inset-0 [opacity:.35]" style={dots} />
        <div className="absolute top-0 left-0 origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`, width: g.width, height: g.height }}>
          <svg className="absolute top-0 left-0 overflow-visible" width={g.width} height={g.height}>
            <defs>
              <marker id="kit-flow-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth={ARROW} markerHeight={ARROW} orient="auto-start-reverse">
                <path d="M1 1L9 5L1 9" fill="none" stroke="context-stroke" strokeWidth={1.6} />
              </marker>
            </defs>
            {g.edges.map((e) => {
              const on = chain ? chain.has(e.from) && chain.has(e.to) : false;
              const d = curve(e.pts);
              return (
                <g key={`${e.from}>${e.to}`} opacity={chain && !on ? DIM : 1}>
                  <path d={d} fill="none" stroke={on ? ACCENT : OUTLINE} strokeWidth={on ? 2.5 : 1.5} markerEnd="url(#kit-flow-arrow)" />
                  {onUnlink && (
                    <path d={d} fill="none" stroke="transparent" strokeWidth={14} className="cursor-pointer" onClick={(ev) => (ev.stopPropagation(), !moved.current && onUnlink({ from: e.from, to: e.to }))}>
                      <title>{`${titleOf(items, e.from)} → ${titleOf(items, e.to)}, 点了删除这条依赖`}</title>
                    </path>
                  )}
                </g>
              );
            })}
          </svg>
          {g.nodes.map((n) => {
            const it = items.find((i) => i.id === n.id)!;
            const ended = it.state === "done" || it.state === "drop";
            const look = it.state === "next" ? "border-transparent" : ended ? "border-transparent bg-sem-muted" : "border-sem-border bg-sem-card";
            const picked = sel === n.id || pre === n.id;
            return (
              <div key={n.id} className="absolute" style={{ left: n.x, top: n.y, width: n.w, height: n.h, opacity: chain && !chain.has(n.id) ? DIM : it.place ? 0.6 : 1 }}>
                {it.place && <span className="absolute -top-5 left-1 max-w-full truncate text-xs text-sem-text-muted">{it.place}</span>}
                {pre === n.id && <span aria-hidden className="absolute -inset-1.5 animate-ping rounded-[18px] border-2" style={{ borderColor: ACCENT }} />}
                <button
                  type="button"
                  data-kit="flow-node"
                  onClick={(ev) => (ev.stopPropagation(), tapNode(n.id))}
                  className={`flex size-full cursor-pointer flex-col justify-center gap-0.5 rounded-[14px] border px-3.5 text-left outline-none transition-colors duration-700 focus-visible:ring-2 focus-visible:ring-sem-accent ${look} ${it.place ? "border-dashed" : ""}`}
                  style={{ background: it.state === "next" || flash.has(n.id) ? ACCENT_SOFT : undefined, boxShadow: picked ? `0 0 0 2px ${ACCENT}` : undefined }}
                >
                  <span className={`max-w-full truncate text-sm font-medium ${ended ? "text-sem-text-muted line-through" : "text-sem-text"}`}>{it.title}</span>
                  <FlowMeta it={{ ...it, unlocks: 0 }} small />
                </button>
              </div>
            );
          })}
        </div>
        {!items.length && <span className="absolute inset-0 grid place-items-center text-sm text-sem-text-muted">还没有事项</span>}
      </div>
    </div>
  );
}
