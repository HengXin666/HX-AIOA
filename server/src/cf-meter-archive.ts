import type { CfEpCell, CfEpHour, CfSqlHour } from "@hx-aioa/protocol";
import { aop } from "./aop/run";
import type { Core } from "./core";
import { SEP, vpsStore } from "./feed-store";

// CF 计量小时桶归档到 VPS (#1504, 切点 cf.meter.archive): Hub 只留 26 小时, 收完的小时按入口合计 (不带语句) 交主人 hxoad 的 pstore, 留 30 天
export const NS_CF_METER = "aioa.cf_meter";
export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;
const KEY_HOUR = "h";
// 平时只交最近 3 小时里收完的 (结束点在 3 小时内) (半小时一次, 覆盖上一轮漏掉的); 每天第一轮 (UTC 0 点后半小时内) 交满 26 小时并删 30 天前的
const RECENT_MS = 3 * HOUR_MS;
const DAILY_MS = 30 * 60_000;
export const KEEP_DAYS = 30;
// 删 30 天前与再前一天 (前一天的清理没跑上时补一次)
const PRUNE_BACK = 2;

// 归档的一条: at 小时起点, arc 归档时刻, e 按入口合计
export type CfMeterRecord = { at: number; arc: number; e: Record<string, CfEpCell> };

export const dayOf = (ms: number) => new Date(Math.floor(ms / DAY_MS) * DAY_MS).toISOString().slice(0, 10);
/** 键: h␟UTC 日␟小时起点; 同一小时重复交只覆盖, 按天的段可整天列或删。 */
export const hourKey = (at: number) => [KEY_HOUR, dayOf(at), String(at)].join(SEP);
export const daySeg = (day: string) => [KEY_HOUR, day, ""].join(SEP);

const cell = (o: Record<string, CfEpCell>, e: string): CfEpCell => (o[e] ??= { n: 0, r: 0, w: 0, ms: 0, c: 0 });

/** 一个计量小时桶按入口合计: 次数取 entries, 行读写取语句行加溢出 (rest), 时长与冷唤醒取 act; 全是 0 的入口不留。 */
export function epHourOf(h: CfSqlHour): CfEpHour {
  const e: Record<string, CfEpCell> = {};
  for (const [k, n] of Object.entries(h.entries ?? {})) cell(e, k).n += n;
  for (const r of h.rows ?? []) {
    const o = cell(e, r.entry);
    o.r += r.r;
    o.w += r.w;
  }
  for (const [k, x] of Object.entries(h.rest ?? {})) {
    const o = cell(e, k);
    o.r += x.r;
    o.w += x.w;
  }
  for (const [k, x] of Object.entries(h.act ?? {})) {
    const o = cell(e, k);
    o.ms += x.ms;
    o.c += x.c;
  }
  for (const [k, o] of Object.entries(e)) if (!o.n && !o.r && !o.w && !o.ms && !o.c) delete e[k];
  return { at: h.at, e };
}

/** 这一轮交哪些小时, 删哪几天: 只交收完的 (整个小时已过去); 每天第一轮交满并清 30 天前。 */
export function archivePlan(hours: CfSqlHour[], now: number): { hours: CfEpHour[]; prune: string[] } {
  const daily = now % DAY_MS < DAILY_MS;
  const closed = hours.filter((h) => h.at + HOUR_MS <= now && (daily || h.at + HOUR_MS >= now - RECENT_MS));
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  const prune = daily ? Array.from({ length: PRUNE_BACK }, (_, i) => dayOf(today - (KEEP_DAYS + i) * DAY_MS)) : [];
  return { hours: closed.map(epHourOf).filter((h) => Object.keys(h.e).length), prune };
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** core:archive-pstore: 写 aioa.cf_meter, 再按天删旧的; VPS 不在 (503) 或连不上时记一行日志跳过, 不抛。 */
export async function archiveCore(core: Core, x: { now: number; hours: CfEpHour[]; prune: string[] }): Promise<{ n: number; pruned: number; skip?: string }> {
  if (!x.hours.length && !x.prune.length) return { n: 0, pruned: 0 };
  try {
    const records = x.hours.map((h) => ({ key: hourKey(h.at), value: { at: h.at, arc: x.now, e: h.e } satisfies CfMeterRecord }));
    const n = records.length ? ((await vpsStore(core, NS_CF_METER, { op: "put", records })).n ?? records.length) : 0;
    let pruned = 0;
    for (const day of x.prune) pruned += (await vpsStore(core, NS_CF_METER, { op: "delete", seg: daySeg(day) })).n ?? 0;
    return { n, pruned };
  } catch (e) {
    console.error("CF 计量小时桶归档跳过:", errText(e));
    return { n: 0, pruned: 0, skip: errText(e) };
  }
}

/** cron halfHourly 里调: 读当天计量 (不读跨天记录), 交收完的小时桶; 整个过程不抛。 */
export async function archiveMeter(core: Core, now = Date.now()): Promise<{ n: number; pruned: number; skip?: string }> {
  try {
    if (!core.meter) return { n: 0, pruned: 0, skip: "没有 SQL 计量" };
    const rep = await core.meter.report(now, false, false);
    const plan = archivePlan(rep.hours ?? [], now);
    return await aop.run(core, "cf.meter.archive", { uid: core.users.ownerId(), now, ...plan }, (x) => archiveCore(core, x));
  } catch (e) {
    console.error("CF 计量小时桶归档失败:", errText(e));
    return { n: 0, pruned: 0, skip: errText(e) };
  }
}
