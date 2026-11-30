import { useEffect, useRef, type RefObject } from "react";
import { FOLLOW_END_BAND } from "../../../agentgui/timeline-const";

const SCROLL_SEL = '[data-slot="conversation"] > [role="log"]';

// 贴底跟随, 补 HX-UI Conversation 缺的两点 (对齐 t3code useTimelineFollow / timelineViewport):
// 1. 跟随中除了内容长高, 滚动区本身变矮 (输入区上方出审批卡, 状态条) 也贴底; 离底 FOLLOW_END_BAND 以内都算在底部
// 2. 发出新消息 (anchor = 最后一条用户消息 id 变了) 时不管翻到哪都回到底部 (anchorNewTurn -> followEnd)
// HX-UI 补上 followEnd 与 end band 后删掉这里 (待提 HX-UI PR)
export function useTimelineFollow(root: RefObject<HTMLElement | null>, anchor: string | undefined): void {
  const follow = useRef(true);
  const el = useRef<HTMLElement | null>(null);
  const pinRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    const node = root.current?.querySelector<HTMLElement>(SCROLL_SEL);
    if (!node) return;
    el.current = node;
    let last = node.scrollTop;
    const gap = () => node.scrollHeight - node.scrollTop - node.clientHeight;
    const pin = () => {
      if (follow.current && gap() > 1) node.scrollTop = node.scrollHeight;
      // 让 HX-UI 按当前位置重算 "回到最新" (内容或滚动区变了但没有滚动事件时它会停在旧值)
      else node.dispatchEvent(new Event("scroll"));
    };
    pinRef.current = pin;
    const onScroll = () => {
      const top = node.scrollTop;
      const g = gap();
      // 往上离开底部一段才松开 (流式长高时会短暂离底, 不算); 回到底部一段内重新跟随
      if (top < last - 1 && g > FOLLOW_END_BAND) follow.current = false;
      else if (g <= FOLLOW_END_BAND) follow.current = true;
      last = top;
    };
    const ro = new ResizeObserver(pin);
    ro.observe(node);
    if (node.firstElementChild) ro.observe(node.firstElementChild);
    node.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      ro.disconnect();
      node.removeEventListener("scroll", onScroll);
    };
  }, [root]);

  const seen = useRef(anchor);
  useEffect(() => {
    if (anchor === seen.current) return;
    seen.current = anchor;
    follow.current = true;
    // 等这一帧布局完再到底
    const id = requestAnimationFrame(() => {
      const node = el.current;
      if (node) node.scrollTop = node.scrollHeight;
    });
    return () => cancelAnimationFrame(id);
  }, [anchor]);
}
