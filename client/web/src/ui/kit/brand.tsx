import type { CSSProperties, ReactNode } from "react";

// 品牌 (#214): 徽章与特色背景只由宿主外框画 (KitPage 页头, 空页), 插件碰不到; 单色, 只用前景色透明度, 不发光不上彩色渐变。
// 与安卓 kit/AioaKitBrand.kt 同一份几何: 24 单位视口, 左右竖线 + 中间 X。
const MARK_PATHS = ["M5 4v16", "M19 4v16", "M8 6l8 12", "M16 6l-8 12"];
const DOT_GAP = 16;
const DOT_R = 1;

/** 品牌徽章 "|X|": 线条字标, 颜色跟随文字色。 */
export function KitBrandMark({ size = 20, className, strokeWidth = 2 }: { size?: number; className?: string; strokeWidth?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" aria-hidden className={className}>
      {MARK_PATHS.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

// 点阵: 每格一个前景色小圆点, 自上而下只淡出透明度; 暗色稍浓一点 (见 index.css 的 --kit-dot)
const DOTS: CSSProperties = {
  backgroundImage: `radial-gradient(circle at center, var(--kit-dot) ${DOT_R}px, transparent ${DOT_R + 0.5}px)`,
  backgroundSize: `${DOT_GAP}px ${DOT_GAP}px`,
  maskImage: "linear-gradient(to bottom, black, transparent)",
};

/** 特色背景: 单色点阵加右上角大号徽章水印; 只放在页头, 卡片与列表里不用。 */
export function KitBackdrop({ children, className }: { children?: ReactNode; className?: string }) {
  return (
    <div className={`relative isolate overflow-hidden ${className ?? ""}`}>
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10" style={DOTS} />
      <KitBrandMark size={120} strokeWidth={1.25} className="pointer-events-none absolute -top-4 right-6 -z-10 text-foreground opacity-[0.04]" />
      {children}
    </div>
  );
}
