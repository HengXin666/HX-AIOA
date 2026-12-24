import type { ViewFlowState } from "@hx-aioa/protocol";

// 依赖流 (#1104) 两种看法共用的小件: 状态圈 (NextTodo 事项行的勾选圈), 颜色只表示状态
export type KitFlowItem = { id: string; title: string; state: ViewFlowState; after?: string[]; meta?: string; tone?: "default" | "muted" | "primary" | "success" | "warning" | "danger"; unlocks?: number; place?: string; ring?: "default" | "muted" | "primary" | "success" | "warning" | "danger" };
// "可做" 用成功色 (NextTodo 的主色翡翠绿只表示可做), 不跟皮肤的强调色走: 单色皮肤里强调色是黑, 会和已完成的灰混
export const ACCENT = "var(--sem-success)";
export const RAIL = "color-mix(in oklab, var(--sem-text-muted) 45%, var(--sem-border))";
export const OUTLINE = "var(--sem-text-muted)";
export const ACCENT_SOFT = `color-mix(in oklab, ${ACCENT} 20%, var(--sem-card))`;
export const META_TONE: Record<string, string> = { danger: "text-sem-danger", warning: "text-sem-warning", primary: "text-sem-success", success: "text-sem-success" };
export const FLOW_STATE_LABEL: Record<ViewFlowState, string> = { next: "可做", wait: "等待中", done: "已完成", drop: "已放弃", hold: "已暂停" };
// 可做圈的颜色 (#1160): 宿主给 ring 时换色 (待办表示优先级), 默认可做绿
export const RING_COLOR: Record<string, string> = { danger: "var(--sem-danger)", warning: "var(--sem-warning)", primary: "var(--sem-accent)", muted: OUTLINE };
// 刚解锁的事项闪一下 primary-container 底色, 同 NextTodo 交互细节 (1.6 秒)
export const FLASH_MS = 1600;

/** 状态圈: 可做主色实线圈, 等待中轨道色虚线圈, 已完成主色实心对勾, 已放弃灰实心叉, 暂停轨道色圈加暂停符; 画在 (cx, cy), 半径 r。 */
export function FlowDot({ state, cx, cy, r, ring }: { state: ViewFlowState; cx: number; cy: number; r: number; ring?: string }) {
  const s = r * 0.45;
  switch (state) {
    case "next":
      return <circle cx={cx} cy={cy} r={r - 1} fill="var(--sem-card)" stroke={(ring && RING_COLOR[ring]) || ACCENT} strokeWidth={2} />;
    case "wait":
      return <circle cx={cx} cy={cy} r={r - 1} fill="var(--sem-card)" stroke={RAIL} strokeWidth={2} strokeDasharray="3.2 3" />;
    case "done":
      return (
        <g>
          <circle cx={cx} cy={cy} r={r} fill={ACCENT} />
          <path d={`M${cx - s} ${cy}l${s * 0.75} ${s * 0.75}l${s * 1.3} -${s * 1.4}`} fill="none" stroke="var(--sem-card)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
        </g>
      );
    case "drop":
      return (
        <g>
          <circle cx={cx} cy={cy} r={r} fill={OUTLINE} />
          <path d={`M${cx - s * 0.8} ${cy - s * 0.8}l${s * 1.6} ${s * 1.6}M${cx + s * 0.8} ${cy - s * 0.8}l-${s * 1.6} ${s * 1.6}`} stroke="var(--sem-card)" strokeWidth={2} strokeLinecap="round" />
        </g>
      );
    case "hold":
      return (
        <g>
          <circle cx={cx} cy={cy} r={r - 1} fill="var(--sem-card)" stroke={RAIL} strokeWidth={2} />
          <path d={`M${cx - s * 0.45} ${cy - s * 0.7}v${s * 1.4}M${cx + s * 0.45} ${cy - s * 0.7}v${s * 1.4}`} stroke={OUTLINE} strokeWidth={2} strokeLinecap="round" />
        </g>
      );
  }
}

/** 次行: meta (按 tone 上色) 与 "解锁 N 项" (主色)。 */
export function FlowMeta({ it, small }: { it: KitFlowItem; small?: boolean }) {
  if (!it.meta && !it.unlocks) return null;
  return (
    <span className={`flex min-w-0 max-w-full items-center gap-2 tabular-nums ${small ? "text-xs" : "text-[13px]"} text-sem-text-muted`}>
      {it.meta && <span className={`truncate ${it.tone ? (META_TONE[it.tone] ?? "") : ""}`}>{it.meta}</span>}
      {!!it.unlocks && <span className="shrink-0 font-medium text-sem-success">↳ 解锁 {it.unlocks} 项</span>}
    </span>
  );
}

/** 刚变成可做或刚出现的事项, 闪一下 (只回应操作: 第一次画不闪)。 */
export function freshlyNext(prev: Map<string, ViewFlowState> | null, items: KitFlowItem[]): Set<string> {
  if (!prev) return new Set();
  return new Set(items.filter((i) => i.state === "next" && prev.get(i.id) !== "next").map((i) => i.id));
}
