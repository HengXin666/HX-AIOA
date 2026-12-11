import type { ReactNode } from "react";

// 流光着色 (#577, docs/design/ui-spec/patterns/glow.md): 一道柔和的渐变光扫过内容。
// blend (默认): 浅色主题 lighten 让深色的字与图标染色, 深色主题 darken 让浅色的染色, 底色不变, 要放在不透明的底上;
// ink (文字高光): 光只落在字的笔画上 (渐变裁到文字), 不看底色, 放在任何底上, 用字自己的颜色做底色。
// 光的颜色取令牌 (info, chart-4, chart-3), 主题插件改这三个令牌就换光的颜色; 画法与时长只在 index.css 的 .aioa-glow, 页面不写混合模式与扫光 (tools/check-glow.ts 守)。
// 外层是 div (能包块级内容); 光带只在内层 .aioa-glow-clip 里裁, 外层不裁, 里面元素的焦点环照常露出。安卓同名件在 kit/KitGlow.kt。
export type KitGlowTrigger = "always" | "hover" | "once";
export type KitGlowLook = "blend" | "ink";

type GlowProps = {
  /** always 常驻循环; hover 指针停在上面时循环 (只在有指针悬停的设备上, 触屏点过不会一直亮); once 每当 play 变大扫一次 (0 不扫) */
  trigger?: KitGlowTrigger;
  play?: number;
  /** blend 混合着色 (默认); ink 文字高光, 只染字本身, 放在任何底上 */
  look?: KitGlowLook;
  className?: string;
  children: ReactNode;
};

/** 流光着色: 包住任意内容, 光扫过时内容染上渐变色; 系统减弱动态效果时不出光 */
export function KitGlow({ trigger = "hover", play = 0, look = "blend", className, children }: GlowProps) {
  const band = look === "blend" && (trigger !== "once" || play > 0);
  // ink 没有光带元素, once 靠两个同样的动画名轮换来重播
  const replay = look === "ink" && trigger === "once" && play > 0 ? (play % 2 ? "a" : "b") : undefined;
  return (
    <div className={`aioa-glow relative ${className ?? ""}`} data-trigger={trigger} data-look={look} data-play={replay}>
      {children}
      {band && (
        <span className="aioa-glow-clip" aria-hidden>
          <span key={trigger === "once" ? play : trigger} className="aioa-glow-band" />
        </span>
      )}
    </div>
  );
}
