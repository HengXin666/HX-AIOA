import type { CtxGatewayAgent } from "./ctx";
import { bridgeBlocked, bridgeWorking } from "./agent-pool";

// 派活选人 (#1158): 同一模型的 Agent 只差名字, 先用已接入 (在 AIOA使用中 下), 空闲, 有额度的; 名字与职位不参与。切点 ctx.dispatch.pick 的 core

// 分档: 越小越先用; 忙, 额度用完, 已用超过 PICK_USED_MAX, 额度读不出的不进 (#1495); 小额度的排在所有充足的后面 (#1589)
export const PICK_TIER = { attachedAmple: 0, freshAmple: 1, attachedSmall: 2, freshSmall: 3 } as const;
export type PickTier = (typeof PICK_TIER)[keyof typeof PICK_TIER];
export const PICK_TIER_TEXT: Record<PickTier, string> = { 0: "已接入 额度充足", 1: "未使用 额度充足", 2: "已接入 小额度", 3: "未使用 小额度" };
// 已用超过这么多 (最紧一项) 就不自动派: 稍大的任务干不完 (#1495 主人定 85%); 读不出额度的也不当有额度
export const PICK_USED_MAX = 85;
export const PICK_LEFT_MIN = 100 - PICK_USED_MAX;
// 额度充足 (#1589): 按量计 (token) 的各项里剩得最少的那项还有这么多; 今日 75k 的账号满额也不到, 8M 的用到 85% 还剩 1.2M
export const PICK_ROOM_MIN = 1_000_000;

export type PickRow = Pick<CtxGatewayAgent, "gateway" | "agentId" | "busy" | "attached" | "localOnly" | "quotaLeft" | "quotaOut" | "quotaMeters" | "bridge" | "refused">;

/** 按量计各项剩余里最少的 token 数; 没有按量计的读数 (只有百分比或读不出) 为 undefined。 */
export function quotaRoom(a: Pick<CtxGatewayAgent, "quotaMeters">): number | undefined {
  const rooms = (a.quotaMeters ?? []).filter((m) => m.unit === "token" && m.limit > 0).map((m) => Math.max(0, m.limit - m.used));
  return rooms.length ? Math.min(...rooms) : undefined;
}

/** 额度充足: 按量计剩余不少于 PICK_ROOM_MIN; 总量读不出的不算 (#1589)。 */
export const quotaAmple = (a: Pick<CtxGatewayAgent, "quotaMeters">): boolean => (quotaRoom(a) ?? 0) >= PICK_ROOM_MIN;

/** 额度用完: 服务端标了 quotaOut (派活收到过 402, P3), 或读数剩 0。 */
export const quotaOutOf = (a: Pick<CtxGatewayAgent, "quotaLeft" | "quotaOut">): boolean => a.quotaOut === true || a.quotaLeft === 0;

/** 额度够接活: 读得出且最紧一项已用不超过 PICK_USED_MAX (#1495)。 */
export const quotaEnough = (a: Pick<CtxGatewayAgent, "quotaLeft" | "quotaOut">): boolean => !quotaOutOf(a) && typeof a.quotaLeft === "number" && a.quotaLeft >= PICK_LEFT_MIN;

/** 一个 Agent 的档; 忙, 额度不够或读不出 (#1495), 本地锁定/仅本地使用, 桥接在跑或卡住 (#1251), 拒接过 (#1294) 的给 undefined (不可派)。 */
export function pickTier(a: PickRow): PickTier | undefined {
  if (a.busy || a.localOnly || !quotaEnough(a) || bridgeBlocked(a.bridge) || a.refused) return undefined;
  if (quotaAmple(a)) return a.attached ? PICK_TIER.attachedAmple : PICK_TIER.freshAmple;
  return a.attached ? PICK_TIER.attachedSmall : PICK_TIER.freshSmall;
}

/** 可派的按档排, 同档剩余 token 多的在前, 再按剩余百分比, 一样多保持原顺序。 */
export function rankDispatch<T extends PickRow>(list: readonly T[]): T[] {
  const rows = list.flatMap((a, i) => {
    const tier = pickTier(a);
    return tier === undefined ? [] : [{ a, i, tier, room: quotaRoom(a) ?? -1, left: a.quotaLeft! }];
  });
  return rows.sort((x, y) => x.tier - y.tier || y.room - x.room || y.left - x.left || x.i - y.i).map((r) => r.a);
}

// working: 桥接有回合在跑; pending: 待报到, 没开工 (#1795); reusable: 已接入且桥接空闲可直接复用 (#1251, 不铸新令牌); quotaLow: 没用完但已用超过 PICK_USED_MAX; quotaUnknown: 额度读不出 (#1495)
export type DispatchStats = { total: number; attached: number; idle: number; idleWithQuota: number; quotaOut: number; quotaLow: number; quotaUnknown: number; busy: number; working: number; pending: number; reusable: number };

/** 现场的数 (#1158 前后对比): 总数, 已接入, 空闲, 空闲有额度 (已用不超过 PICK_USED_MAX), 额度用完, 快用完, 读不出, 忙。 */
export function dispatchStats(list: readonly PickRow[]): DispatchStats {
  const s: DispatchStats = { total: list.length, attached: 0, idle: 0, idleWithQuota: 0, quotaOut: 0, quotaLow: 0, quotaUnknown: 0, busy: 0, working: 0, pending: 0, reusable: 0 };
  for (const a of list) {
    if (a.attached) s.attached++;
    if (quotaOutOf(a)) s.quotaOut++;
    else if (typeof a.quotaLeft !== "number") s.quotaUnknown++;
    else if (a.quotaLeft < PICK_LEFT_MIN) s.quotaLow++;
    if (bridgeWorking(a.bridge)) s.working++;
    else if (a.bridge?.state === "pending") s.pending++;
    if (a.bridge?.state === "idle" && pickTier(a) !== undefined) s.reusable++;
    if (a.busy) s.busy++;
    else {
      s.idle++;
      if (quotaEnough(a)) s.idleWithQuota++;
    }
  }
  return s;
}

/** ctx.dispatch.pick 的 core: pick 是排好的可派列表, stats 是现场的数。 */
export const dispatchPickCore = <T extends PickRow>(agents: readonly T[]): { pick: T[]; stats: DispatchStats } => ({ pick: rankDispatch(agents), stats: dispatchStats(agents) });
// 补读概况 (#1808 第三刀, 带额度的人员池调用才有): known 读数簿里的读数, failing 退避中 (softFailing 其中超时/连不上/上游慢的短退避), tried 10 分钟内刚排过的, oldestMin 最旧读数几分钟前;
// total 本 Hub 唤醒以来各种结果累计, last 最近一批 (ok 读到, hard 网关明说的错或没读数, soft 超时/连不上/上游慢, late Worker 列表没等到、后台送回; msMax 最慢一个的用时, reasons 失败原因计数)
export type CtxQuotaFillTally = { ok: number; hard: number; soft: number; late: number };
export type CtxQuotaFill = { gateway: string; known: number; failing: number; softFailing: number; tried: number; oldestMin?: number; total: CtxQuotaFillTally; last?: { at: number; tally: CtxQuotaFillTally; msMax: number; reasons: Record<string, number> } };
