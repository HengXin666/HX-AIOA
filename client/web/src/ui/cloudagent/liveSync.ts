// 对话页跟上云端 (#230 回归): 事件流的每一条都要送到, 不能当成一个状态值传 (同一刻到的 "落定" 和随后的忙闲会互相覆盖, 重取就丢了);
// 再加兜底定时重取: 事件流断了或上游漏发时, 开着的对话也会自己跟上
import { useEffect, useRef } from "react";
import { CA_REPLY_FRAME, type CaReplyFrame, type CloudAgentStreamEvent } from "@hx-aioa/protocol";
import * as ca from "../../core/cloud-agent";
import { Emitter } from "../../core/emitter";
import { onPush } from "../../core/push-sync";
import type { StreamState } from "./stream";

/** 事件流 -> 对话页: 逐条派发, 不合并 */
export type CaEvents = Emitter<CloudAgentStreamEvent>;
export const caEvents = (): CaEvents => new Emitter<CloudAgentStreamEvent>();

// 事件流通着时的兜底间隔 (上游漏发也能跟上), 断着时更勤; 每次都打 Hub 再打上游
const SAFETY_LIVE_MS = 120_000;
const SAFETY_OFF_MS = 30_000;
// 直连断着等回复: 平时靠 ca_reply 帧, 这个只兜没配回调的接入 (#1169)
const REPLY_FALLBACK_MS = 30_000;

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

/**
 * 别处发起的回复 (Hark 自己的会话, 定时任务, 另一端) 上游不发 message 事件: 看到这个会话从忙变闲,
 * 或会话列表里它的最近活动时间往后挪了, 就重取一次。key 换了 (换会话) 只记新值不重取。
 */
export function useSettleReload(busy: boolean, activityAt: number | undefined, key: string, reload: () => void): void {
  const ref = useRef(reload);
  ref.current = reload;
  const last = useRef({ key, busy, activityAt });
  useEffect(() => {
    const was = last.current;
    last.current = { key, busy, activityAt };
    if (was.key !== key) return;
    const settled = was.busy && !busy;
    const moved = activityAt !== undefined && was.activityAt !== undefined && activityAt > was.activityAt;
    if (settled || moved) ref.current();
  }, [key, busy, activityAt]);
}

/** 直连不可用时: 网关回调到 Hub 推 ca_reply 帧 (#1169) 或长连接重连后, 按 messageId 问一次, 回完了调 done; 单次失败不打断 */
export function useReplyPoll(target: ca.CloudTarget | null, messageId: string | undefined, done: () => void): void {
  const ref = useRef(done);
  ref.current = done;
  const key = target && messageId ? `${target.gateway}|${target.accountId}|${target.projectId}|${messageId}` : "";
  useEffect(() => {
    if (!target || !messageId) return;
    let alive = true;
    const ask = () => void ca.caReply(target, messageId).then((r) => alive && !r.pending && ref.current(), () => undefined);
    const off = onPush((f) => f.t === CA_REPLY_FRAME && (f as CaReplyFrame).gateway === target.gateway && (f as CaReplyFrame).messageId === messageId, ask);
    // 没配回调的接入收不到 ca_reply, 只剩慢取兜底; 调用方只在页面可见且直连断着时传 target
    const t = setInterval(ask, REPLY_FALLBACK_MS);
    return () => {
      alive = false;
      off();
      clearInterval(t);
    };
  }, [key]);
}
