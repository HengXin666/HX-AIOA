import { AnimatePresence, m } from "motion/react";
import { spring } from "@hx/ui/motion";
import { STATUS_TONE, STATUS_ZH, type WfStatus, type WfStepStatus } from "../../../../agentgui/workflow";

const VIEW = "0 0 16 16";
const STROKE = 1.6;
const DRAW = { pathLength: 1, opacity: 1 };
const HIDE = { pathLength: 0, opacity: 0 };
const SPIN = { rotate: 360 };
const SPIN_T = { repeat: Infinity, ease: "linear", duration: 1.1 } as const;
const PULSE = { opacity: [1, 0.35, 1] };
const PULSE_T = { repeat: Infinity, duration: 1.6 };
const DASHED = new Set<WfStatus>(["stopped", "skipped", "cancelled"]);

/**
 * 运行状态图标 (SVG, 跟随 currentColor): 运行中 = 转动的弧, 等你回答 = 问号 (呼吸), 已暂停 = 两竖, 完成 = 对勾 (描出来),
 * 跳过 = 跳过箭头, 已停止 / 已取消 = 虚线圈 + 方块 / 斜杠。系统减弱动效时 MotionProvider 直接给终态。
 */
export function RunGlyph({ status, className = "size-4" }: { status: WfStatus; className?: string }) {
  return (
    <svg viewBox={VIEW} className={`shrink-0 ${STATUS_TONE[status]} ${className}`} fill="none" stroke="currentColor" strokeWidth={STROKE} strokeLinecap="round" strokeLinejoin="round" role="img" aria-label={STATUS_ZH[status]}>
      {status === "running" ? (
        <>
          <circle cx="8" cy="8" r="6.4" opacity="0.25" />
          <m.circle cx="8" cy="8" r="6.4" strokeDasharray="10 40" style={{ originX: "50%", originY: "50%" }} animate={SPIN} transition={SPIN_T} />
        </>
      ) : (
        <m.circle cx="8" cy="8" r="6.4" initial={false} animate={{ strokeDasharray: DASHED.has(status) ? "2.2 2" : "0 0" }} />
      )}
      <AnimatePresence initial={false} mode="popLayout">
        {status === "waiting" && (
          <m.g key="q" initial={{ scale: 0 }} animate={{ scale: 1, ...PULSE }} exit={{ scale: 0 }} transition={{ scale: spring.bouncy, opacity: PULSE_T }} style={{ originX: "50%", originY: "50%" }}>
            <path d="M6.3 6.3a1.8 1.8 0 1 1 2.5 1.6c-.5.2-.8.6-.8 1.1v.3" />
            <circle cx="8" cy="11.2" r=".5" fill="currentColor" stroke="none" />
          </m.g>
        )}
        {status === "paused" && <m.path key="p" d="M6.5 5.6v4.8M9.5 5.6v4.8" initial={HIDE} animate={DRAW} exit={HIDE} transition={{ duration: 0.25 }} />}
        {status === "completed" && <m.path key="c" d="M5.2 8.3 7.2 10.2 10.9 6" initial={HIDE} animate={DRAW} exit={HIDE} transition={{ duration: 0.3 }} />}
        {status === "skipped" && <m.path key="s" d="M5.4 8h4.6M8.4 6.2 10.2 8 8.4 9.8M10.8 6v4" initial={HIDE} animate={DRAW} exit={HIDE} transition={{ duration: 0.3 }} />}
        {status === "stopped" && <m.rect key="t" x="6" y="6" width="4" height="4" rx=".6" fill="currentColor" stroke="none" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={spring.snappy} style={{ originX: "50%", originY: "50%" }} />}
        {status === "cancelled" && <m.path key="x" d="M5.4 10.6 10.6 5.4" initial={HIDE} animate={DRAW} exit={HIDE} transition={{ duration: 0.25 }} />}
      </AnimatePresence>
    </svg>
  );
}

/** 状态药丸: 图标 + 文字 + 淡底, 不只靠颜色 */
export function RunPill({ status }: { status: WfStatus }) {
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full border border-current/25 bg-current/10 px-2 py-0.5 text-xs font-medium ${STATUS_TONE[status]}`}>
      <RunGlyph status={status} className="size-3.5" />
      <m.span key={status} initial={{ opacity: 0, y: 2 }} animate={{ opacity: 1, y: 0 }}>
        {STATUS_ZH[status]}
      </m.span>
    </span>
  );
}

export type StepState = WfStepStatus | "pending" | "waiting";
const STEP_TONE: Record<StepState, string> = { pending: "text-muted-foreground/60", running: "text-info", waiting: "text-warning", completed: "text-success", failed: "text-destructive" };
export const STEP_STATE_ZH: Record<StepState, string> = { pending: "未开始", running: "进行中", waiting: "等你回答", completed: "完成", failed: "失败" };

/** 步骤节点: 未开始 = 虚线小圈, 进行中 = 转动弧, 等回答 = 呼吸实心点, 完成 = 实心圆 + 白对勾, 失败 = 实心圆 + 叉 */
export function StepNode({ state }: { state: StepState }) {
  const solid = state === "completed" || state === "failed";
  return (
    <svg viewBox={VIEW} className={`size-5 shrink-0 ${STEP_TONE[state]}`} fill="none" stroke="currentColor" strokeWidth={STROKE} strokeLinecap="round" strokeLinejoin="round" role="img" aria-label={STEP_STATE_ZH[state]}>
      <m.circle cx="8" cy="8" r="6.4" initial={false} animate={{ fill: solid ? "currentColor" : "var(--background)", strokeDasharray: state === "pending" ? "2 2" : "0 0" }} transition={{ duration: 0.25 }} />
      {state === "running" && <m.circle cx="8" cy="8" r="3.6" strokeDasharray="6 20" style={{ originX: "50%", originY: "50%" }} animate={SPIN} transition={SPIN_T} />}
      {state === "waiting" && <m.circle cx="8" cy="8" r="2.4" fill="currentColor" stroke="none" animate={PULSE} transition={PULSE_T} />}
      <AnimatePresence initial={false}>
        {state === "completed" && <m.path key="c" d="M5.2 8.3 7.2 10.2 10.9 6" stroke="var(--background)" initial={HIDE} animate={DRAW} exit={HIDE} transition={{ duration: 0.3, delay: 0.1 }} />}
        {state === "failed" && <m.path key="f" d="M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4" stroke="var(--background)" initial={HIDE} animate={DRAW} exit={HIDE} transition={{ duration: 0.25 }} />}
      </AnimatePresence>
    </svg>
  );
}

const RING_R = 15;
const RING_C = 2 * Math.PI * RING_R;

/** 进度环: 完成步数 / 总步数, 弧长随进度弹到位, 中间写 done/total */
export function ProgressRing({ done, total, status, size = 40 }: { done: number; total: number; status: WfStatus; size?: number }) {
  const f = total ? Math.min(1, done / total) : 0;
  return (
    <svg viewBox="0 0 36 36" width={size} height={size} className={`shrink-0 ${STATUS_TONE[status]}`} role="img" aria-label={`进度 ${done}/${total}`}>
      <circle cx="18" cy="18" r={RING_R} fill="none" stroke="currentColor" strokeWidth="3" opacity="0.15" />
      <m.circle cx="18" cy="18" r={RING_R} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" transform="rotate(-90 18 18)" strokeDasharray={RING_C} initial={{ strokeDashoffset: RING_C }} animate={{ strokeDashoffset: RING_C * (1 - f) }} transition={spring.smooth} />
      <text x="18" y="18" textAnchor="middle" dominantBaseline="central" className="fill-foreground num" fontSize="9" fontWeight="600">
        {done}/{total}
      </text>
    </svg>
  );
}

/** 列表行里的细进度条: 每步一格, 完成的着色, 当前格呼吸 */
export function StepTicks({ done, total, status }: { done: number; total: number; status: WfStatus }) {
  if (!total) return null;
  return (
    <span className={`flex items-center gap-0.5 ${STATUS_TONE[status]}`} aria-label={`第 ${Math.min(done + 1, total)} / ${total} 步`}>
      {Array.from({ length: total }, (_, i) => (
        <m.span key={i} className="h-1 w-3 rounded-full bg-current" initial={false} animate={i < done ? { opacity: 1 } : i === done && status === "running" ? PULSE : { opacity: 0.18 }} transition={i === done && status === "running" ? PULSE_T : { duration: 0.2 }} />
      ))}
    </span>
  );
}
