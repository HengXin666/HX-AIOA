import { reachDueAt, type CtxChatBot } from "@hx-aioa/protocol";
import { useEffect } from "react";
import { ctx } from "../../core/ctx";

/**
 * 右栏开着且页面在前台时, 桥接 Agent 的网关连通 (#861) 靠服务端推的 ctx_reach 帧更新 (#1719 第三刀);
 * 只在最早一个连通结论过了半个新鲜期 (一直没推来新的) 时重读一次让服务端补探, 回到前台马上读一次。
 */
export function useReachPoll(channel: string, bots: readonly CtxChatBot[]): void {
  const due = reachDueAt(bots.filter((b) => b.joined && (b.target || b.bridged)).map((b) => b.reach));
  useEffect(() => {
    if (due === null) return;
    const tick = () => {
      if (document.visibilityState === "visible") ctx.refreshBots(channel);
    };
    const t = setTimeout(tick, Math.max(0, due - Date.now()));
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearTimeout(t);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [channel, due]);
}
