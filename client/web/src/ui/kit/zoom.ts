// KitImageViewer 的缩放换算 (对照安卓 KitImageViewer 的 zoomAround): 纯函数, 自测见 zoom.check.ts
export const ZOOM_MAX = 5;
export const ZOOM_DOUBLE = 2.5;
export const ZOOM_STEP = 1.25;

export type View = { s: number; x: number; y: number };
export const FIT: View = { s: 1, x: 0, y: 0 };

/** 以 (fx, fy) (相对视口中心) 为不动点缩放到 to 倍, 限在 1..ZOOM_MAX; 回到 1 倍时归位。 */
export function zoomTo(v: View, to: number, fx = 0, fy = 0): View {
  const s = Math.min(ZOOM_MAX, Math.max(1, to));
  if (s === 1) return FIT;
  const k = s / v.s;
  return { s, x: fx - (fx - v.x) * k, y: fy - (fy - v.y) * k };
}

/** 双击: 放大着就复原, 否则在点击处放大到 ZOOM_DOUBLE。 */
export const doubleTap = (v: View, fx: number, fy: number): View => (v.s > 1 ? FIT : zoomTo(v, ZOOM_DOUBLE, fx, fy));
