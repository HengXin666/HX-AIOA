// 阅读层左右滑 (#853, 切点 ui.feed.swipe 的 core:): 主人原话 "页面设计成从左侧弹出: 如果用户往右滑, 就把它缩回去; 如果往左滑, 就展示下一篇文章"
// 入参: 一次手势的横向位移 dx (右为正), 纵向位移 dy, 用时 ms, 阅读层宽 w, 有没有下一篇; 结果: 收回 / 下一篇 / 回弹。插件可改阈值或换方向
export type FeedSwipe = "close" | "next" | "stay";

// 滑过宽度的 22%, 或快速一甩 (0.5 像素每毫秒且至少 40 像素) 就算数; 纵向比横向多就是在读 (上下滚), 不算
export const SWIPE_RATIO = 0.22;
const FLICK_SPEED = 0.5;
const FLICK_MIN = 40;
// 触控板双指横滑累计到这么多像素算一次 (wheel deltaX), 停顿这么久重新计
export const WHEEL_STEP = 120;
export const WHEEL_IDLE_MS = 180;

export function feedSwipe(dx: number, dy: number, ms: number, w: number, hasNext: boolean): FeedSwipe {
  if (Math.abs(dy) > Math.abs(dx)) return "stay";
  const far = Math.abs(dx) >= w * SWIPE_RATIO;
  const flick = Math.abs(dx) >= FLICK_MIN && Math.abs(dx) / Math.max(ms, 1) >= FLICK_SPEED;
  if (!far && !flick) return "stay";
  if (dx > 0) return "close";
  return hasNext ? "next" : "stay";
}

/** 拖动中阅读层跟手的位移: 往右跟手; 往左没有下一篇时只给三分之一的阻尼, 告诉人到头了。 */
export function feedSwipeFollow(dx: number, hasNext: boolean): number {
  if (dx >= 0 || hasNext) return dx;
  return dx / 3;
}

/** 触控板横滑: 累计 deltaX (右滑手指 = 内容往右 = deltaX 为负), 过了一步给出动作并清零。 */
export function feedWheel(acc: number, deltaX: number, hasNext: boolean): { acc: number; go: FeedSwipe } {
  const next = acc - deltaX;
  if (next >= WHEEL_STEP) return { acc: 0, go: "close" };
  if (next <= -WHEEL_STEP) return { acc: 0, go: hasNext ? "next" : "stay" };
  return { acc: next, go: "stay" };
}
