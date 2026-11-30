import { sumUsage, type AgentMessage, type AgentUsage } from "@hx/ui/agent";
import type { AgTokenTotals } from "@hx-aioa/protocol";

// 底栏 "累计" 以探针给的整段总数 (stats.tot) 为准: 网页只加载最近几轮, 刷新后只加已加载的轮会偏低甚至没有。
// 差额放进一条不显示的 system 消息排在最前, 只交给用量条 (SessionMeter / ComposerMeters / ContextLeft), 不进时间线;
// 每项取两者大的 (探针升级前的旧会话, 总数可能比已加载的还少); 上下文与费用不动 (费用已由 withLive 给累计值)
export const TOTALS_ID = "hx-usage-total";

export function totalsOf(tot: AgTokenTotals): AgentUsage {
  return { inputTokens: tot.in + tot.cr + tot.cw, outputTokens: tot.out, cachedInputTokens: tot.cr, cacheWriteTokens: tot.cw };
}

const KEYS = ["inputTokens", "outputTokens", "cachedInputTokens", "cacheWriteTokens"] as const;

export function withTotals(msgs: AgentMessage[], tot: AgTokenTotals | undefined | null): AgentMessage[] {
  if (!tot) return msgs;
  const want = totalsOf(tot);
  const have = sumUsage(msgs);
  const gap: AgentUsage = {};
  for (const k of KEYS) {
    const d = (want[k] ?? 0) - (have[k] ?? 0);
    if (d > 0) gap[k] = d;
  }
  if (!Object.keys(gap).length) return msgs;
  return [{ id: TOTALS_ID, role: "system", parts: [], usage: gap }, ...msgs];
}
