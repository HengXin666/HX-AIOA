import { useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { TONE } from "./tone.gen";

// 迷你走势 (对齐安卓 MiniSpark): 无轴, 淡填充; 起点空心, 最低点语义绿, 最后一个点实心; refs 是推送方给的参考线 (目标价, 之前最低), 虚线;
// 给了 tip 能读数: 鼠标悬停出线色虚竖线与放大的点, 单行气泡居中在点上方, 贴着图顶上留出的一条, 不盖图外的文字, 左右不出图
export type KitSparkRef = { value: number; label?: string };

const FILL = 0.3;
const STROKE = 1.75;
const PAD = 3;
const DOT = 2.5;
const LOW_DOT = 2.75;
const ACTIVE_DOT = 3.5;
const HALO = 1.5;
const CURSOR_W = 1.5;
const CURSOR_DASH = "3 2";
const REF_DASH = "4 3";
const REF_FONT = 10;
// 带名字的参考线在下半截就在图底多留一行写名字, 在上半截就在图顶留 (图加高, 曲线不压扁), 同安卓 MiniSpark
const REF_LABEL_H = REF_FONT + 2;
// 气泡那一条的高: 11px 字 + 上下 3px
export const KIT_SPARK_BAND = 20;

/** 读第 i 个点时的气泡, 横向居中在点上, 夹在图内。 */
function Bubble({ x, width, text }: { x: number; width: number; text: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => setW(ref.current?.offsetWidth ?? 0), [text]);
  const left = Math.max(0, Math.min(width - w, x - w / 2));
  return (
    <span
      ref={ref}
      role="status"
      className="pointer-events-none absolute top-0 rounded-full bg-sem-text px-2 py-[3px] font-mono text-[11px] leading-[14px] font-medium whitespace-nowrap text-sem-background tabular-nums shadow-sm"
      style={{ left, visibility: w ? "visible" : "hidden" }}
    >
      {text}
    </span>
  );
}

export function KitSpark({
  values,
  shape = values,
  color = TONE.primary,
  height = 36,
  refs = [],
  lowAt,
  tip,
}: {
  values: number[];
  /** 画图用的值 (如抬过底的), 读数按 values */
  shape?: number[];
  color?: string;
  /** 曲线区的高, 给了 tip 时上面另加一条气泡的位置 */
  height?: number;
  /** 参考线, 纵向范围会撑到能看见它们 */
  refs?: KitSparkRef[];
  /** 标出的最低点下标 (与最后一个点重合时只画最后一个) */
  lowAt?: number;
  /** 第 i 个点的读数, 一行 */
  tip?: (i: number) => string;
}) {
  const id = useId().replace(/:/g, "");
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const n = shape.length;
  const band = tip ? KIT_SPARK_BAND : 0;
  // 参考线按真值, 曲线按 shape; 两者同一纵轴时用真值的范围
  const plot = refs.length ? values : shape;
  const all = [...plot, ...refs.map((r) => r.value)];
  const lo = Math.min(...all);
  const span = Math.max(...all) - lo || 1;
  const half = lo + span / 2;
  const labelLo = refs.some((r) => r.label && r.value <= half) ? REF_LABEL_H : 0;
  const labelHi = refs.some((r) => r.label && r.value > half) ? REF_LABEL_H : 0;
  const total = band + labelHi + height + labelLo;
  const h = height - PAD * 2;
  const dx = n > 1 ? width / (n - 1) : 0;
  const yOf = (v: number) => band + labelHi + PAD + (1 - (v - lo) / span) * h;
  const pts = plot.map((v, i) => [i * dx, yOf(v)] as const);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
  const area = `${line}L${width},${total}L0,${total}Z`;
  const read = (e: MouseEvent) => {
    if (!tip || !dx) return;
    const r = e.currentTarget.getBoundingClientRect();
    setActive(Math.max(0, Math.min(n - 1, Math.round((e.clientX - r.left) / dx))));
  };
  const last = n - 1;
  const low = lowAt !== undefined && lowAt !== last ? pts[lowAt] : undefined;
  const at = active === null ? undefined : pts[active];
  return (
    <div ref={box} className="relative w-full" style={{ height: total }} onMouseMove={read} onMouseLeave={() => setActive(null)} data-kit-spark>
      {width > 0 && n > 1 && (
        <svg width={width} height={total} className="absolute inset-0 overflow-visible" aria-hidden>
          <defs>
            <linearGradient id={`ks-${id}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={FILL} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          {refs.map((r) => {
            const y = yOf(r.value);
            // 名字放在曲线离得远的那一头, 曲线在线上方就写在线下, 反之写在线上
            const end = Math.abs(pts[0]![1] - y) > Math.abs(pts[n - 1]![1] - y) ? 0 : n - 1;
            // 写在线下会出图 (线贴着底) 时改写在线上
            const below = pts[end]![1] < y && y + REF_FONT + 1 <= total;
            return (
              <g key={`${r.value}-${r.label ?? ""}`}>
                <line x1={0} x2={width} y1={y} y2={y} stroke="var(--sem-text-muted)" strokeOpacity={0.7} strokeDasharray={REF_DASH} strokeWidth={1} />
                {r.label && (
                  <text x={end ? width : 0} y={below ? y + REF_FONT + 1 : y - 3} textAnchor={end ? "end" : "start"} fontSize={REF_FONT} fill="var(--sem-text-muted)">
                    {r.label}
                  </text>
                )}
              </g>
            );
          })}
          <path d={area} fill={`url(#ks-${id})`} />
          <path d={line} fill="none" stroke={color} strokeWidth={STROKE} strokeLinejoin="round" strokeLinecap="round" />
          <circle cx={pts[0]![0]} cy={pts[0]![1]} r={DOT - 0.5} fill="var(--sem-card)" stroke={color} strokeWidth={1.25} />
          {low && <circle cx={low[0]} cy={low[1]} r={LOW_DOT} fill="var(--sem-success)" stroke="var(--sem-card)" strokeWidth={1} />}
          <circle cx={pts[last]![0]} cy={pts[last]![1]} r={DOT + 0.5} fill={color} stroke="var(--sem-card)" strokeWidth={1} />
          {at && (
            <>
              <line x1={at[0]} x2={at[0]} y1={band} y2={total} stroke={color} strokeWidth={CURSOR_W} strokeDasharray={CURSOR_DASH} />
              <circle cx={at[0]} cy={at[1]} r={ACTIVE_DOT} fill={color} stroke="var(--sem-card)" strokeWidth={HALO} />
            </>
          )}
        </svg>
      )}
      {tip && at && active !== null && <Bubble x={at[0]} width={width} text={tip(active)} />}
    </div>
  );
}
