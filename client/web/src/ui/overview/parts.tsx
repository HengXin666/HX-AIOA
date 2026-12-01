import { m } from "motion/react";
import type { ReactNode } from "react";
import { KitBlock, KitQuiet, KitStat } from "../kit";
import { TONE, type Tone } from "../kit/tone";

// 总览的公共件 (对照安卓 kit: Panel, SectionTitle, Ring, Meter, CountUp); 区块, 空态, 数字格与配色 #214 起归 AIOA Kit, 这里转出旧名字
export { SERIES, seriesOf, tint, TONE, type Tone } from "../kit/tone";

/** 旧名字: 一块区域, 即 KitBlock; tone 只留给需要表态的计数 (danger)。 */
export function Section({ tone, icon, ...p }: Omit<Parameters<typeof KitBlock>[0], "danger"> & { icon: ReactNode; tone?: Tone }) {
  return <KitBlock {...p} icon={icon ?? undefined} danger={tone === "danger"} />;
}

// 旧名字: 服务器 / 开发看板与星标待办还在用
export const Panel = (p: Omit<Parameters<typeof Section>[0], "icon"> & { icon?: ReactNode }) => <Section {...p} icon={p.icon ?? null} />;

/** 旧名字: 卡片内空态, 即 KitQuiet。 */
export const Quiet = KitQuiet;

/** 旧名字: 一项事实数据, 即 KitStat。 */
export const Feat = KitStat;

const RING_R = 22;
const RING_W = 5;
const RING_BOX = (RING_R + RING_W) * 2;

/** 进度环 (对照安卓 kit Ring): 弧从 0 画到 value, 中间放头像或图标。 */
export function Ring({ value, color, delay = 0, children }: { value: number; color: string; delay?: number; children?: ReactNode }) {
  const c = RING_R + RING_W;
  return (
    <div className="relative grid size-[54px] shrink-0 place-items-center">
      <svg viewBox={`0 0 ${RING_BOX} ${RING_BOX}`} className="absolute inset-0 size-full -rotate-90" aria-hidden>
        <circle cx={c} cy={c} r={RING_R} fill="none" stroke="var(--muted)" strokeWidth={RING_W} />
        <m.circle
          cx={c}
          cy={c}
          r={RING_R}
          fill="none"
          stroke={color}
          strokeWidth={RING_W}
          strokeLinecap="round"
          initial={{ pathLength: 0, opacity: 0 }}
          animate={{ pathLength: Math.max(0.001, Math.min(1, value)), opacity: value > 0 ? 1 : 0 }}
          transition={{ type: "spring", stiffness: 60, damping: 18, delay }}
        />
      </svg>
      <span className="relative grid size-9 place-items-center overflow-hidden rounded-full">{children}</span>
    </div>
  );
}

const SEGMENTS = 20;

/** 分段负载条 (对照安卓 kit Meter): 亮起的格子依次点亮, 超过 80% 变黄, 超过 90% 变红。 */
export function Meter({ pct, color, delay = 0 }: { pct: number | undefined; color: string; delay?: number }) {
  const on = pct === undefined ? 0 : Math.round((Math.min(100, Math.max(0, pct)) / 100) * SEGMENTS);
  const hot = pct !== undefined && pct >= 90 ? TONE.danger : pct !== undefined && pct >= 80 ? TONE.warning : color;
  return (
    <div className="flex h-2 flex-1 gap-[2px]" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct === undefined ? undefined : Math.round(pct)}>
      {Array.from({ length: SEGMENTS }, (_, i) => (
        <m.span
          key={i}
          className="flex-1 rounded-[2px]"
          initial={{ opacity: 0.25, scaleY: 0.6 }}
          animate={{ opacity: i < on ? 1 : 0.18, scaleY: 1 }}
          transition={{ delay: delay + i * 0.018, duration: 0.25 }}
          style={{ background: i < on ? hot : "var(--muted-foreground)" }}
        />
      ))}
    </div>
  );
}

// 一项事实, 横排紧凑: 数字 + 说明
export function Fact({ value, label, color }: { value: ReactNode; label: string; color?: string }) {
  return (
    <span className="flex items-baseline gap-1 text-xs text-muted-foreground">
      <span className="text-sm font-semibold text-foreground tabular-nums" style={color ? { color } : undefined}>
        {value ?? "-"}
      </span>
      {label}
    </span>
  );
}
