import { CTX_REACH_POLL_MS, type CtxChatBot } from "@hx-aioa/protocol";
import { useEffect } from "react";
import { ctx } from "../../core/ctx";

/** 右栏开着且页面在前台时, 有桥接 Agent 就隔 CTX_REACH_POLL_MS 重读本群在读, 网关连通 (#861) 跟着更新; 回到前台马上读一次。 */
export function useReachPoll(channel: string, bots: readonly CtxChatBot[]): void {
  const on = bots.some((b) => b.joined && b.target);
  useEffect(() => {
    if (!on) return;
    const tick = () => {
      if (document.visibilityState === "visible") ctx.refreshBots(channel);
    };
    const t = setInterval(tick, CTX_REACH_POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [channel, on]);
}
