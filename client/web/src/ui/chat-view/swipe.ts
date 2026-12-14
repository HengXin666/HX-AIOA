import { SWIPE_QUOTE_AT, SWIPE_QUOTE_MAX } from "@hx-aioa/protocol";

// 切点 ui.chat.message.swipe 的手势 (#689, 对标 QQ / Telegram 左滑回复, 与安卓 kit swipeDone 同值): 纯函数, 自测 swipe.check.ts
// 横向超过这么多且比竖向大才算左滑, 免得和上下滚动抢
export const SWIPE_SLOP = 8;
// 触控板一次滑动的滚轮事件之间最长间隔, 超过算新的一次
export const WHEEL_IDLE_MS = 220;

export type SwipeStep = { offset: number; armed: boolean };

/** dx 是手指相对按下时的横向位移 (左为负): 气泡跟手左移, 过阈值后阻尼, 不超过上限; armed 表示松手就引用。 */
export function swipeStep(dx: number): SwipeStep {
  const pull = Math.max(0, -dx);
  const offset = pull <= SWIPE_QUOTE_AT ? pull : Math.min(SWIPE_QUOTE_MAX, SWIPE_QUOTE_AT + (pull - SWIPE_QUOTE_AT) / 3);
  return { offset: -offset, armed: pull >= SWIPE_QUOTE_AT };
}

/** 按下后的位移是不是在左滑 (而不是上下滚, 或往右)。 */
export const isSwipe = (dx: number, dy: number): boolean => dx <= -SWIPE_SLOP && Math.abs(dx) > Math.abs(dy) * 1.5;
