import type { ReactNode } from "react";

// 流光着色 (#577, docs/design/ui-spec/patterns/glow.md): 一道柔和的渐变光扫过内容, 浅色主题 lighten 让深色的字与图标染色, 深色主题 darken 让浅色的染色, 底色不变。
// 光的颜色取令牌 (info, chart-4, chart-3), 主题插件改这三个令牌就换光的颜色; 画法与时长只在 index.css 的 .aioa-glow, 页面不写混合模式 (tools/check-glow.ts 守)。
// 安卓同名件在 kit/KitGlow.kt。
export type KitGlowTrigger = "always" | "hover" | "once";

type GlowProps = {
  /** always 常驻循环; hover 指针停在上面时循环; once 每当 play 变大扫一次 (0 不扫) */
  trigger?: KitGlowTrigger;
  play?: number;
  className?: string;
  children: ReactNode;
};

/** 流光着色: 包住任意内容, 光扫过时深色内容 (深色主题是浅色内容) 染上渐变色; 系统减弱动态效果时不出光 */
export function KitGlow({ trigger = "hover", play = 0, className, children }: GlowProps) {
  const band = trigger !== "once" || play > 0;
  return (
    <span className={`aioa-glow relative block overflow-hidden ${className ?? ""}`} data-trigger={trigger}>
      {children}
      {band && <span key={trigger === "once" ? play : trigger} className="aioa-glow-band" aria-hidden />}
    </span>
  );
}
