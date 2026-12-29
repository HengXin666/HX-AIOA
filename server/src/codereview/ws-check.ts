import { wsBlockOf } from "@hx-aioa/protocol";
import type { GrantAdvices } from "../ctx/grant-points";
import { CR_SUBMIT_ACTION } from "./constants";
import type { CodeReviewService } from "./plugin";

// 工作区自检 (#2273 S4): 本轮令牌报上来的自检不通 (判据只有协议 wsBlockOf), 还在派出中的工作区轮降成只看 diff 并记下原因, 任务卡与总评照它写
export const WS_CHECK_ASPECTS: GrantAdvices<CodeReviewService> = {
  "agent.workspace.check": async (svc, _jp, next) => {
    const out = await next();
    const g = out.grant;
    // 只看带本插件写动作的令牌 (内存判断), 别的 Agent 的自检不读库
    if (!svc.store || !g.actions?.includes(CR_SUBMIT_ACTION)) return out;
    const block = wsBlockOf(g);
    if (!block) return out;
    const r = await svc.store.roundByGrant(g.id).catch(() => null);
    if (r?.state === "dispatched" && r.mode === "workspace") await svc.store.moveRound({ ...r, mode: "diff", meta: { ...(r.meta ?? {}), wsBlock: block } }, r).catch((e: unknown) => console.warn("评审轮降级只看 diff 没记下:", e));
    return out;
  },
};
