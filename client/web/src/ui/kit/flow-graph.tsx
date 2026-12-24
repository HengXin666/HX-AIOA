import { FLOW_GRAPH_DESK, flowCycle, flowEdges, flowEnded, flowGraph, flowLit, type DepEdge } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Check, Link2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type WheelEvent as RWheelEvent } from "react";
import { kitToast } from "./feedback";
import { ACCENT, ACCENT_SOFT, FlowMeta, OUTLINE, type KitFlowItem } from "./flow-parts";
import { KitChips } from "./picker";
import { KitQuiet } from "./states";

// 依赖流的关系图看法 (#1254, 照 NextTodo docs/ui/graph.md 与 Graph.tsx): 电脑从左到右, 排法见协议 flow-graph.ts;
// 画布占满剩下的高, 网点随平移缩放; 点事项亮前后链; "连线" 依次点前置与后续, 成环拒绝并列出环; 点线删除 (调用方确认)
const K_MIN = 0.35;
const K_MAX = 2.5;
// 第一屏原大, 缩到这个倍数能放下才缩 (字还看得清)
const K_START = 0.8;
const DIM = 0.28;
const EDGE_DIM = 0.2;
const DRAG_PX = 4;
const DOT_GAP = 22;
const PAD = 24;
const ARROW = 7;
const SHOW_DONE = "aioa.flow.graphDone";

type View = { x: number; y: number; k: number };

/** 折点连成平滑曲线: 每段水平出, 水平进; 同一高度的两点之间是直线。 */
function curve(pts: [number, number][]): string {
  let d = `M${pts[0]![0]} ${pts[0]![1]}`;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1]!;
    const [bx, by] = pts[i]!;
    const mx = (ax + bx) / 2;
    d += ay === by ? `L${bx} ${by}` : `C${mx} ${ay} ${mx} ${by} ${bx} ${by}`;
  }
  return d;
}

const clampK = (k: number) => Math.min(K_MAX, Math.max(K_MIN, k));
const quote = (items: KitFlowItem[], id: string) => `“${items.find((i) => i.id === id)?.title ?? id}”`;
const readDone = () => {
  try {
    return localStorage.getItem(SHOW_DONE) === "1";
  } catch {
    return false;
  }
};

export type FlowGraphProps = { items: KitFlowItem[]; flash: Set<string>; onLink?: (from: string, to: string) => void; onUnlink?: (e: DepEdge) => void; onUndoLink?: (e: DepEdge) => void };

export function FlowGraph({ items: all, flash, onLink, onUnlink, onUndoLink }: FlowGraphProps) {
  const [done, setDone] = useState(readDone);
  const items = useMemo(() => (done ? all : all.filter((i) => !flowEnded(i.state))), [all, done]);
  const edges = useMemo(() => flowEdges(items, true), [items]);
  // 只在事项或依赖增减时重排, 改标题与状态不让图跳动
  const shape = JSON.stringify([items.map((i) => i.id), edges]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const g = useMemo(() => flowGraph(items, edges, FLOW_GRAPH_DESK), [shape]);
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ x: PAD, y: PAD, k: 1 });
  const [sel, setSel] = useState<string | null>(null);
  const [linking, setLinking] = useState(false);
  const [pre, setPre] = useState<string | null>(null);
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null);
  const moved = useRef(false);

  // 第一屏: 原大, 缩到 0.8 能放下就缩; 放得下居中, 放不下从第一层开始
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const w = el.clientWidth;
    const h = el.clientHeight;
    const k = Math.max(K_START, Math.min(1, (w - PAD * 2) / Math.max(1, g.width), (h - PAD * 2) / Math.max(1, g.height)));
    const at = (room: number, size: number) => (size * k + PAD * 2 <= room ? (room - size * k) / 2 : PAD);
    setView({ k, x: at(w, g.width), y: at(h, g.height) });
  }, [g.width, g.height]);

  useEffect(() => {
    if (!linking) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && !(e.target as Element).closest?.("input, textarea") && (setLinking(false), setPre(null));
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [linking]);

  const hl = sel && !linking && items.some((i) => i.id === sel) ? sel : null;
  const lit = useMemo(() => (hl ? flowLit(edges, hl) : null), [hl, edges]);
  const near = useMemo(() => {
    if (!lit || !hl) return null;
    const s = new Set<string>([hl]);
    for (const k of lit) for (const id of k.split(">")) s.add(id);
    return s;
  }, [lit, hl]);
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
    // 再点前置是点错了, 取消选择
    if (pre === id) return setPre(null);
    const ring = flowCycle(all, pre, id);
    if (ring) kitToast.error(`添加该依赖将形成循环: ${[pre, ...ring].map((x) => quote(all, x)).join(" → ")}`);
    else {
      const e = { from: pre, to: id };
      onLink?.(pre, id);
      kitToast(`已将${quote(all, id)}排在${quote(all, pre)}之后`, onUndoLink ? { undo: () => onUndoLink(e) } : undefined);
    }
    setPre(null);
  };
  const toggleLink = () => (setLinking((l) => !l), setPre(null), setSel(null));
  const tip = !linking ? null : pre ? `请点选后续事项, 该事项将排在${quote(all, pre)}之后` : "请先点选前置事项";
  const step = DOT_GAP * view.k;
  const dots = { backgroundImage: `radial-gradient(circle, ${OUTLINE} 1.1px, transparent 1.3px)`, backgroundSize: `${step}px ${step}px`, backgroundPosition: `${view.x}px ${view.y}px` };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex min-h-8 items-center gap-2 px-4">
        <KitChips
          label="关系图筛选"
          multiple
          options={[{ value: "done", label: "显示已完成" }]}
          value={done ? ["done"] : []}
          onChange={(v) => {
            const on = v.includes("done");
            setDone(on);
            try {
              localStorage.setItem(SHOW_DONE, on ? "1" : "0");
            } catch {
              /* 本机存不了就只管这一次 */
            }
          }}
        />
        <span className="flex-1" />
        {onLink && (
          <Button size="sm" variant={linking ? "default" : "outline"} onClick={toggleLink}>
            {linking ? <Check className="size-3.5" /> : <Link2 className="size-3.5" />}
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
        className="relative h-[max(420px,calc(100dvh-260px))] cursor-grab touch-none overflow-hidden active:cursor-grabbing"
      >
        <div aria-hidden className="absolute inset-0 opacity-45" style={dots} />
        <div className="absolute top-0 left-0 origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`, width: g.width, height: g.height }}>
          <svg className="absolute top-0 left-0 overflow-visible" width={g.width} height={g.height}>
            <defs>
              <marker id="kit-flow-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth={ARROW} markerHeight={ARROW} orient="auto-start-reverse">
                <path d="M1 1.5L8 5L1 8.5" fill="none" stroke="context-stroke" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
              </marker>
            </defs>
            {g.edges.map((e) => {
              const on = !!lit?.has(`${e.from}>${e.to}`);
              const d = curve(e.pts);
              return (
                <g key={`${e.from}>${e.to}`} opacity={lit && !on ? EDGE_DIM : 1} className="transition-opacity duration-200">
                  <path d={d} fill="none" stroke={on ? ACCENT : OUTLINE} strokeOpacity={on ? 1 : 0.7} strokeWidth={on ? 2.2 : 1.6} markerEnd="url(#kit-flow-arrow)" />
                  {onUnlink && !linking && (
                    <path d={d} fill="none" stroke="transparent" strokeWidth={18} className="cursor-pointer" onClick={(ev) => (ev.stopPropagation(), !moved.current && onUnlink({ from: e.from, to: e.to }))}>
                      <title>{`${quote(items, e.from)} → ${quote(items, e.to)}, 点了删除这条依赖`}</title>
                    </path>
                  )}
                </g>
              );
            })}
          </svg>
          {g.nodes.map((n) => {
            const it = items.find((i) => i.id === n.id)!;
            const ended = flowEnded(it.state);
            const ready = it.state === "next" && !it.place;
            const look = it.place ? "border-dashed border-sem-text-muted bg-sem-card/80" : ready ? "border-transparent" : ended ? "border-transparent bg-sem-muted" : "border-sem-border bg-sem-card";
            const ring = hl === n.id ? `0 0 0 2px var(--sem-background), 0 0 0 4px ${ACCENT}` : undefined;
            // 次行只放一样 (NextTodo: 可做时间 > 截止 > 等 N 项), 服务端给的第一样
            const meta = it.meta?.split(" · ")[0];
            return (
              <div key={n.id} className="absolute transition-opacity duration-200" style={{ left: n.x, top: n.y, width: n.w, height: n.h, opacity: near && !near.has(n.id) ? DIM : it.place ? 0.75 : 1 }}>
                {it.place && <span className="absolute -top-5 left-1 max-w-full truncate text-xs text-sem-text-muted">{it.place}</span>}
                {pre === n.id && <span aria-hidden className="absolute -inset-1.5 animate-ping rounded-[18px] border-2" style={{ borderColor: ACCENT }} />}
                <button
                  type="button"
                  data-kit="flow-node"
                  onClick={(ev) => (ev.stopPropagation(), tapNode(n.id))}
                  className={`flex size-full cursor-pointer flex-col justify-center gap-0.5 rounded-[14px] border px-3 text-left outline-none transition-[background-color,box-shadow] duration-700 focus-visible:ring-2 focus-visible:ring-sem-accent ${look}`}
                  style={{ background: ready || flash.has(n.id) ? ACCENT_SOFT : undefined, boxShadow: ring }}
                >
                  <span className={`max-w-full truncate text-sm font-medium ${ended ? "text-sem-text-muted line-through" : "text-sem-text"}`}>{it.title}</span>
                  <FlowMeta it={{ ...it, meta, unlocks: 0 }} small />
                </button>
              </div>
            );
          })}
        </div>
        {tip && (
          <div role="status" className="pointer-events-none absolute top-2 left-1/2 z-10 max-w-[calc(100%-32px)] -translate-x-1/2 truncate rounded-full bg-sem-text px-4 py-2.5 text-sm text-sem-background shadow-lg">
            {tip}
          </div>
        )}
        {!items.length && (
          <div className="absolute inset-0 grid place-items-center">
            <KitQuiet>没有未完成的事项</KitQuiet>
          </div>
        )}
      </div>
    </div>
  );
}
