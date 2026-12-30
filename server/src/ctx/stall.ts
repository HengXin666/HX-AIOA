import { SETTING_STALL_AFTER, stallJudgeCore, type StallPrint } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import type { Core } from "../core";

// 停滞指纹 (#2424 i2, 切点 ctx.stall.judge): 心跳带来的 diff 哈希 / 测试通过数 / 工具调用序列只留内存 (瞬时状态不落库), 对账时逐个判
// 连续几次不变算停滞等量化报告 (#2420) 定, 没配 ctx.stall.after 只把候选记进对账日志 (影子), 不改任务状态
const RING = 32;
const prints = new WeakMap<Core, Map<string, StallPrint[]>>();

const ringOf = (core: Core): Map<string, StallPrint[]> => {
  let m = prints.get(core);
  if (!m) prints.set(core, (m = new Map()));
  return m;
};

/** 记一次指纹 (who: 令牌 id); 三项都没有的不记, 免得把 "没上报" 当成 "没变"。 */
export function notePrint(core: Core, who: string, p: StallPrint): void {
  if (p.diffHash === undefined && p.toolSeq === undefined && p.testsPassed === undefined) return;
  const m = ringOf(core);
  m.set(who, [...(m.get(who) ?? []), p].slice(-RING));
}

/** 配了的停滞阈值 (正整数), 没配给 undefined (只记候选)。 */
export async function stallAfter(core: Core): Promise<number | undefined> {
  const v = (await core.config.settings())[SETTING_STALL_AFTER];
  return Number.isInteger(v) && (v as number) > 1 ? (v as number) : undefined;
}

/** 对账时判一轮: 每个有指纹的令牌过 ctx.stall.judge, 只回候选与停滞的。 */
export async function stallRound(core: Core, uid: string): Promise<{ who: string; same: number; stalled: boolean }[]> {
  const after = await stallAfter(core);
  const out: { who: string; same: number; stalled: boolean }[] = [];
  for (const [who, list] of ringOf(core)) {
    const v = await aop.run(core, "ctx.stall.judge", { uid, who, prints: list, ...(after ? { after } : {}) }, async (x) => stallJudgeCore(x.prints, x.after));
    if (v.candidate || v.stalled) out.push({ who: core.ctx.store.grant(who)?.name ?? who, same: v.same, stalled: v.stalled });
  }
  return out;
}
