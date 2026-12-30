import { SWIPE_QUOTE_AT } from "@hx-aioa/protocol";
import { useRef, useState, type PointerEvent, type WheelEvent } from "react";
import { isSwipe, swipeStep, WHEEL_IDLE_MS } from "./swipe";

type Start = { x: number; y: number; id: number; on: boolean };

/**
 * 消息行左滑 (#689): 触屏与触控笔按住左拖, 触控板双指左滑; 鼠标拖动留给选字, 不算。
 * 返回气泡位移, 是否已过阈值, 以及挂在行上的事件; onSwipe 为空时什么都不做。
 */
export function useSwipe(onSwipe?: () => void) {
  const [dx, setDx] = useState(0);
  const start = useRef<Start | null>(null);
  const wheel = useRef({ sum: 0, at: 0, fired: false });
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const step = swipeStep(dx);
  const end = (fire: boolean) => {
    if (fire && swipeStep(dx).armed) onSwipe?.();
    start.current = null;
    setDx(0);
  };
  if (!onSwipe) return { offset: 0, armed: false, handlers: {} };
  const handlers = {
    onPointerDown: (e: PointerEvent) => {
      if (e.pointerType === "mouse") return;
      // 行里另有自己入口的一条 (一件事一张卡里的气泡, #2394) 不算这一行的左滑
      if ((e.target as HTMLElement).closest?.("[data-own-row]") && !e.currentTarget.matches("[data-own-row]")) return;
      start.current = { x: e.clientX, y: e.clientY, id: e.pointerId, on: false };
    },
    onPointerMove: (e: PointerEvent) => {
      const s = start.current;
      if (!s || s.id !== e.pointerId) return;
      const ddx = e.clientX - s.x;
      if (!s.on) {
        if (!isSwipe(ddx, e.clientY - s.y)) return;
        s.on = true;
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      setDx(Math.min(0, ddx));
    },
    onPointerUp: () => end(true),
    onPointerCancel: () => end(false),
    onWheel: (e: WheelEvent) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) * 2) return;
      const w = wheel.current;
      if (e.timeStamp - w.at > WHEEL_IDLE_MS) Object.assign(w, { sum: 0, fired: false });
      w.at = e.timeStamp;
      w.sum += e.deltaX;
      if (!w.fired && w.sum >= SWIPE_QUOTE_AT) {
        w.fired = true;
        onSwipe();
      }
      setDx(w.fired ? 0 : -Math.max(0, w.sum));
      if (idle.current) clearTimeout(idle.current);
      idle.current = setTimeout(() => setDx(0), WHEEL_IDLE_MS);
    },
  };
  return { offset: step.offset, armed: step.armed, handlers };
}
