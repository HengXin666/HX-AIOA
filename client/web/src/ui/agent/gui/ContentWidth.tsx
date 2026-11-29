import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent, type ReactNode } from "react";

// 正文宽度 (照 DSH dsh-client-ui-conversation): 默认 min(列宽 64%, 920) 且不小于 680; 拖两侧手柄对称改宽, 最小 640, 最大 列宽 - 176; 存本机, 双击恢复默认
const WIDTH_KEY = "aioa.ag.contentWidth";
const CONTENT_MIN = 640;
const EDGE_BUDGET = 176;
const DEFAULT_MIN = 680;
const DEFAULT_MAX = 920;
const DEFAULT_RATIO = 0.64;

const readPref = (): number | null => {
  const v = Number(localStorage.getItem(WIDTH_KEY));
  return Number.isFinite(v) && v > 0 ? v : null;
};
export function resolveWidth(col: number, pref: number | null): number {
  const max = Math.max(CONTENT_MIN, col - EDGE_BUDGET);
  if (pref !== null) return Math.min(Math.max(pref, CONTENT_MIN), max);
  return Math.max(DEFAULT_MIN, Math.min(col * DEFAULT_RATIO, DEFAULT_MAX));
}

function Handle({ side, width, onWidth, onReset }: { side: "left" | "right"; width: number; onWidth: (w: number) => void; onReset: () => void }) {
  const from = useRef<{ x: number; w: number } | null>(null);
  const down = (e: RPointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    from.current = { x: e.clientX, w: width };
  };
  const move = (e: RPointerEvent) => {
    if (!from.current) return;
    const dx = e.clientX - from.current.x;
    onWidth(from.current.w + (side === "right" ? dx : -dx) * 2);
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="拖动调整正文宽度, 双击恢复默认"
      title="拖动调整正文宽度, 双击恢复默认"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={() => (from.current = null)}
      onDoubleClick={onReset}
      className="group absolute inset-y-0 z-10 hidden w-3 cursor-col-resize md:block"
      style={{ [side]: `calc((100% - ${width}px) / 2 - 0.375rem)` }}
    >
      <span aria-hidden className="mx-auto block h-full w-px bg-transparent transition-colors group-hover:bg-border group-active:bg-brand/60" />
    </div>
  );
}

// 包住会话列: 量列宽, 给子树设 --ag-content-w (消息与输入框都按它定宽), 两侧放拖拽手柄
export function ContentWidth({ children, className }: { children: ReactNode; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [col, setCol] = useState(0);
  const [pref, setPref] = useState<number | null>(readPref);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setCol(el.clientWidth));
    ro.observe(el);
    setCol(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const width = col ? resolveWidth(col, pref) : DEFAULT_MAX;
  const set = useCallback(
    (w: number) => {
      const v = Math.round(resolveWidth(col, w));
      setPref(v);
      localStorage.setItem(WIDTH_KEY, String(v));
    },
    [col],
  );
  const reset = () => {
    setPref(null);
    localStorage.removeItem(WIDTH_KEY);
  };
  return (
    <div ref={box} className={`relative ${className ?? ""}`} style={{ "--ag-content-w": `${width}px` } as CSSProperties}>
      {children}
      {col > CONTENT_MIN + EDGE_BUDGET && (
        <>
          <Handle side="left" width={width} onWidth={set} onReset={reset} />
          <Handle side="right" width={width} onWidth={set} onReset={reset} />
        </>
      )}
    </div>
  );
}
