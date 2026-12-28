import type { CtxGatewayAgent } from "./ctx";
import { bridgeBlocked, bridgeBusy, bridgeWorking } from "./agent-pool";

// 派活选人 (#1158): 同一模型的 Agent 只差名字, 先用已接入 (在 AIOA使用中 下), 空闲, 有额度的; 名字与职位不参与。切点 ctx.dispatch.pick 的 core

// 分档: 越小越先用; 只有可派 (pickBlock 没原因) 的进档 (#1929: 小额度与总量未知的也不进, 同人员池 "可用")
export const PICK_TIER = { attached: 0, fresh: 1 } as const;
export type PickTier = (typeof PICK_TIER)[keyof typeof PICK_TIER];
export const PICK_TIER_TEXT: Record<PickTier, string> = { 0: "已接入 额度充足", 1: "未使用 额度充足" };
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

/** 额度上不能自动派的原因 (#1929): 用完, 读不出, 已用超过 85%, 总量太小或未知; 都没有给 undefined。服务端接人前单查一个账号也用它。 */
export function quotaBlock(a: Pick<CtxGatewayAgent, "quotaLeft" | "quotaOut" | "quotaMeters">): string | undefined {
  if (quotaOutOf(a)) return "额度用完";
  if (typeof a.quotaLeft !== "number") return "额度读不出";
  if (a.quotaLeft < PICK_LEFT_MIN) return `已用 ${100 - a.quotaLeft}%, 超过 ${PICK_USED_MAX}%`;
  const room = quotaRoom(a);
  if (room === undefined) return "额度总量读不出";
  if (room < PICK_ROOM_MIN) return "额度总量太小";
  return undefined;
}

/** 不能自动派的原因 (#1929 唯一判据): 忙, 仅本地使用, 工作区不通 (#2024, wsBlockOf), 桥接在跑或卡住 (#1251), 拒接过 (#1294), 再加 quotaBlock; 可派给 undefined。 */
export function pickBlock(a: PickRow): string | undefined {
  if (a.busy) return "忙";
  if (a.localOnly) return "仅本地使用";
  if (a.bridge?.wsBlock) return a.bridge.wsBlock;
  if (a.refused) return "拒接过";
  if (bridgeBlocked(a.bridge)) return "桥接在跑或卡住";
  return quotaBlock(a);
}

export const pickable = (a: PickRow): boolean => pickBlock(a) === undefined;

/** 一个 Agent 的档; 不可派 (pickBlock 有原因) 的给 undefined。 */
export function pickTier(a: PickRow): PickTier | undefined {
  if (!pickable(a)) return undefined;
  return a.attached ? PICK_TIER.attached : PICK_TIER.fresh;
}

/** 可派的按档排, 同档剩余 token 多的在前, 再按剩余百分比, 一样多保持原顺序。 */
export function rankDispatch<T extends PickRow>(list: readonly T[]): T[] {
  const rows = list.flatMap((a, i) => {
    const tier = pickTier(a);
    return tier === undefined ? [] : [{ a, i, tier, room: quotaRoom(a) ?? -1, left: a.quotaLeft! }];
  });
  return rows.sort((x, y) => x.tier - y.tier || y.room - x.room || y.left - x.left || x.i - y.i).map((r) => r.a);
}

// working: 桥接有回合在跑; pending: 待报到, 没开工 (#1795); reusable: 已接入且桥接空闲可直接复用 (#1251, 不铸新令牌); busySettled: 忙但桥接回合已落定 (多为网关快照报忙, #2254); busyElsewhere: 忙但没有本服务的桥接; busy = working + pending + busySettled + busyElsewhere (回合在跑但工作区不通的另计, 见人员池 工作区不通); quotaLow: 没用完但已用超过 PICK_USED_MAX; quotaUnknown: 额度读不出 (#1495); quotaSmall: 总量太小或未知 (#1929)
export type DispatchStats = { total: number; attached: number; idle: number; idleWithQuota: number; quotaOut: number; quotaLow: number; quotaUnknown: number; quotaSmall: number; busy: number; working: number; pending: number; reusable: number; busySettled: number; busyElsewhere: number };

/** 现场的数 (#1158 前后对比): 总数, 已接入, 空闲, 空闲有额度 (额度上可派, 同 quotaBlock #1929), 额度用完, 快用完, 读不出, 总量太小或未知, 忙。 */
export function dispatchStats(list: readonly PickRow[]): DispatchStats {
  const s: DispatchStats = { total: list.length, attached: 0, idle: 0, idleWithQuota: 0, quotaOut: 0, quotaLow: 0, quotaUnknown: 0, quotaSmall: 0, busy: 0, working: 0, pending: 0, reusable: 0, busySettled: 0, busyElsewhere: 0 };
  for (const a of list) {
    if (a.attached) s.attached++;
    if (quotaOutOf(a)) s.quotaOut++;
    else if (typeof a.quotaLeft !== "number") s.quotaUnknown++;
    else if (a.quotaLeft < PICK_LEFT_MIN) s.quotaLow++;
    else if (!quotaAmple(a)) s.quotaSmall++;
    if (bridgeWorking(a.bridge)) s.working++;
    else if (a.bridge?.state === "pending") s.pending++;
    if (a.bridge?.state === "idle" && pickTier(a) !== undefined) s.reusable++;
    if (a.busy) {
      s.busy++;
      if (!a.bridge) s.busyElsewhere++;
      else if (!bridgeBusy(a.bridge)) s.busySettled++;
    } else {
      s.idle++;
      if (!quotaBlock(a)) s.idleWithQuota++;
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
