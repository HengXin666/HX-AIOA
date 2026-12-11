// 资料卡的事实行 (#416, 对照安卓 ChatProfile): 本群发言条数与最近一次, Agent 的可读群, 活跃, 接入与下次触发; 纯函数, 自测 sender-facts.check.ts
import { triggerView, type ChatAgent } from "@hx-aioa/protocol";

export type Fact = { label: string; value: string };
type MsgLike = { ts: number; deleted?: unknown; source: { id: string } };

/** 这个来源在已加载的消息里发了几条, 最近一条什么时候。 */
export function spoke(items: readonly MsgLike[], sourceId: string): { count: number; last?: number } {
  let count = 0;
  let last: number | undefined;
  for (const m of items) {
    if (m.deleted || m.source.id !== sourceId) continue;
    count++;
    last = Math.max(last ?? 0, m.ts);
  }
  return { count, ...(last ? { last } : {}) };
}

/** 本群发言: "12 条 · 最近 3 分钟前"; more 表示更早的还没加载, 条数后加 "+"。 */
export function spokeFact(s: { count: number; last?: number }, more: boolean, when: (ts: number) => string): Fact {
  if (!s.count) return { label: "本群发言", value: more ? "已加载的消息里没有" : "还没发过言" };
  return { label: "本群发言", value: `${s.count}${more ? "+" : ""} 条${s.last ? ` · 最近 ${when(s.last)}` : ""}` };
}

/** Agent 卡: 还能读哪些群 (本群以外), 最近活跃, 接入时间与接入者 (只有群主或插件能接入), 下次触发。 */
export function agentFacts(a: ChatAgent, here: string, titleOf: (channel: string) => string, when: (ts: number) => string, now: number): Fact[] {
  const others = a.reads.filter((c) => c !== here);
  const seen = Math.max(a.active ?? 0, a.joined ?? 0);
  const out: Fact[] = [{ label: "可读的群", value: others.length ? `本群, ${others.map(titleOf).join(", ")}` : "只有本群" }];
  out.push({ label: "最近活跃", value: seen ? when(seen) : "还没报到" });
  out.push({ label: "接入于", value: when(a.created) });
  out.push({ label: "接入者", value: a.plugin ? `插件 ${a.plugin}` : "群主" });
  if (a.trigger) {
    const v = triggerView(a.trigger, a.lastRun, now);
    out.push({ label: "下次触发", value: v.next ? `${when(v.next)}${v.late ? " · 已迟到" : ""}` : v.parsed ? "没有下一次" : `看不懂 ${a.trigger.expr}` });
  }
  return out;
}
