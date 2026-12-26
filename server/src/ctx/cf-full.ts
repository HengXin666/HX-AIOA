import type { CfCover, CfFullItem, CfFullLoad, CfTimeline } from "@hx-aioa/protocol";
import { cfTimeline } from "../api-cf-timeline";
import { CF_BUDGET } from "../cf-budget";
import type { Env } from "../env";
import { LAG_MS } from "./cf-cover";

// 满载推算 (#1511): 全账号按小时账单, 已结算小时里最忙的一小时 × 24 对红线 (免费额度 × CF_BUDGET.red), 不拿空闲小时摊平。
// 账单只读 (已有的时段序列, 缓存 5 分钟, 与 Web CF 额度页共用), 不改账单口径, 不碰 SQLite。
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const HOURS_DAY = 24;
// 五项资源: 预算键 → 时段序列键; rows 标出行读写, 峰值小时另列回收丢段
const ITEMS: readonly { key: string; series: string; rows?: "r" | "w" }[] = [
  { key: "rowsWritten", series: "doRowsWritten", rows: "w" },
  { key: "rowsRead", series: "doRowsRead", rows: "r" },
  { key: "doRequests", series: "doRequests" },
  { key: "doDuration", series: "doDuration" },
  { key: "workerRequests", series: "workerRequests" },
];

/** 纯计算: settledTo 之前 (整小时都落在它前面) 的小时才算已结算; cover 给每小时的回收丢段与当天 lost / outside。 */
export function fullLoadOf(tl: CfTimeline, settledTo: number, cover?: CfCover): CfFullLoad {
  const hours = Math.max(0, Math.min(tl.count, Math.floor((settledTo - tl.start) / tl.bucketMs)));
  const lostAt = new Map((cover?.hourly ?? []).map((h) => [h.at, h.lost]));
  const items = ITEMS.map(({ key, series, rows }): CfFullItem => {
    const s = tl.series.find((x) => x.key === series);
    const limit = s?.limit ?? 0;
    const red = limit * (CF_BUDGET[key]?.red ?? 1);
    const base = { key, label: s?.label ?? key, unit: s?.unit ?? "", limit, red };
    if (!s || s.unavailable || !s.points) return { ...base, peak: 0, full: 0, gap: -red, unavailable: s?.unavailable ?? "没有这项时段序列" };
    let peak = 0;
    let peakAt: number | undefined;
    s.points.slice(0, hours).forEach((v, i) => {
      if (peakAt === undefined || v > peak) ((peak = v), (peakAt = tl.start + i * tl.bucketMs));
    });
    const full = peak * HOURS_DAY;
    const lost = rows && peakAt !== undefined ? lostAt.get(peakAt)?.[rows] : undefined;
    return { ...base, peak, ...(peakAt !== undefined ? { peakAt } : {}), full, gap: full - red, ...(lost ? { lost } : {}) };
  });
  return { at: tl.at, settledTo: tl.start + hours * tl.bucketMs, hours, items, ...(cover ? { lost: { ...cover.lost }, outside: { ...cover.outside } } : {}) };
}

/** 当天按取数时刻减滞后余量往前的整点结算; 前一天取那天整天, 结算到日末。 */
/** 满载推算要的小时账单曲线 (#1906): 与计量无关, 可以和计量并行先取。 */
export const fullTimeline = (env: Env, prev: boolean, now: number): Promise<CfTimeline> => cfTimeline(env, "1h", prev ? Math.floor(now / DAY_MS) * DAY_MS - 1 : now);

export async function fullLoad(env: Env, prev: boolean, now: number, cover?: CfCover, timeline?: Promise<CfTimeline>): Promise<CfFullLoad> {
  const tl = await (timeline ?? fullTimeline(env, prev, now));
  const settledTo = prev ? tl.start + DAY_MS : Math.floor((tl.at - LAG_MS) / HOUR_MS) * HOUR_MS;
  return fullLoadOf(tl, settledTo, cover);
}
