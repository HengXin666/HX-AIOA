import type { ReactNode } from "react";

// 工作中环 (#581, docs/design/ui-spec/presence.md R.spin 头像环): Agent 工作时头像外一圈转动的渐变环, 大头像右上角三个跳点。
// 环的颜色只取令牌 (info, chart-4, chart-3, 与 KitGlow 同一组), 主题插件改令牌就换色; 画法与时长只在 index.css 的 .aioa-working-ring,
// 页面不写 conic-gradient 与旋转动画 (tools/check-working-ring.ts 守)。系统减弱动效时环静止, 跳点不跳。安卓同名件下一片做。
const DOTS_MIN = 36;

type Props = {
  /** 是否在工作; false 时只画 children */
  active: boolean;
  /** 头像边长 (px), 决定是否带跳点 */
  size: number;
  children: ReactNode;
};

/** 包住一张圆形头像: active 时外圈画转动的令牌色环, 36px 及以上右上角带三个跳点 */
export function KitWorkingRing({ active, size, children }: Props) {
  return (
    <span className="relative inline-block shrink-0" style={{ width: size, height: size }} data-working={active ? "" : undefined}>
      {active && <span aria-hidden className="aioa-working-ring" />}
      {children}
      {active && size >= DOTS_MIN && (
        <span aria-hidden className="aioa-working-dots">
          {[0, 1, 2].map((i) => (
            <span key={i} style={{ animationDelay: `${i * 150}ms` }} />
          ))}
        </span>
      )}
    </span>
  );
}
