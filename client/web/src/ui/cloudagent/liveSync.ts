// 对话页跟上云端 (#230 回归): 事件流的每一条都要送到, 不能当成一个状态值传 (同一刻到的 "落定" 和随后的忙闲会互相覆盖, 重取就丢了);
// 再加兜底定时重取: 事件流断了或上游漏发时, 开着的对话也会自己跟上
import { useEffect, useRef } from "react";
import type { CloudAgentStreamEvent } from "@hx-aioa/protocol";
import { Emitter } from "../../core/emitter";
import type { StreamState } from "./stream";

/** 事件流 -> 对话页: 逐条派发, 不合并 */
export type CaEvents = Emitter<CloudAgentStreamEvent>;
export const caEvents = (): CaEvents => new Emitter<CloudAgentStreamEvent>();

// 事件流通着时的兜底间隔 (上游漏发也能跟上), 断着时更勤
const SAFETY_LIVE_MS = 30_000;
const SAFETY_OFF_MS = 8_000;

/** 订阅事件; handler 每次渲染换新也不重订 */
export function useCaEvents(events: CaEvents, handler: (e: CloudAgentStreamEvent) => void): void {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => events.on((e) => ref.current(e)), [events]);
}

/** 页面开着就定时重取当前会话; 回到前台立即重取一次 */
export function useSafetyRefresh(active: boolean, stream: StreamState, key: string, reload: () => void): void {
  const ref = useRef(reload);
  ref.current = reload;
  const first = useRef(true);
  useEffect(() => {
    if (!active) return;
    // 刚进会话那次由换会话的逻辑取, 这里只管 "从后台回来"
    if (first.current) first.current = false;
    else ref.current();
    const t = setInterval(() => ref.current(), stream === "live" ? SAFETY_LIVE_MS : SAFETY_OFF_MS);
    return () => clearInterval(t);
  }, [active, stream === "live", key]);
}
