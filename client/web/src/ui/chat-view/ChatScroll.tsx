import { useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { NEAR_BOTTOM_PX } from "./model";

/**
 * 消息列表的滚动: 新消息到达时只有本来就在底部才跟着滚, 往上翻历史时不打扰; 滚到顶加载更早的一页并保持位置。
 * count 变化 (新消息) 与 tick 变化 (正在逐字的那条变长) 都会触发贴底。
 */
export function useChatScroll(count: number, older?: () => Promise<unknown> | undefined, tick?: unknown) {
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useLayoutEffect(() => {
    const el = box.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [count, tick]);
  const onScroll = () => {
    const el = box.current;
    if (!el) return;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
    if (el.scrollTop !== 0) return;
    const h = el.scrollHeight;
    void older?.()?.then(() => requestAnimationFrame(() => (el.scrollTop = el.scrollHeight - h)));
  };
  return { box, stick, onScroll };
}

/** 消息列表的滚动区与居中的列; lead 放在列外 (加载中之类的提示)。群聊与云 Agent 对话共用。 */
export function ChatScroll({ box, onScroll, lead, children }: { box: RefObject<HTMLDivElement | null>; onScroll: () => void; lead?: ReactNode; children: ReactNode }) {
  return (
    <div ref={box} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
      {lead}
      <div className="mx-auto flex max-w-3xl flex-col gap-1">{children}</div>
    </div>
  );
}

/** 列表下方那一行: 群聊里 "某某 正在输入", 云 Agent 里忙闲与实时动态。 */
export function ChatStatusLine({ children }: { children?: ReactNode }) {
  return (
    <p className="h-5 px-4 text-xs text-muted-foreground" aria-live="polite">
      {children}
    </p>
  );
}
