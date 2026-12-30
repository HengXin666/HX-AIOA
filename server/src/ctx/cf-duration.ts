import { CF_DO_GB, type CfCoverHour, type CfDurEntry, type CfDurHour, type CfDuration, type CfSqlHour } from "@hx-aioa/protocol";
import type { BilledObject } from "./cf-cover";

// DO 时长对账 (#1406): 账单 15 分钟桶的 duration (GB-s) 按小时合计, 对计量小时桶里入口活跃并集 × 0.125 GB。
// 链式空档 (#1800): chainSec 模型账单 (入口区间加 10 秒尾巴的并集) 对账单看模型准不准, saveTop 每类入口去掉能省的墙钟。
// 差额是入口跑完到休眠的空转 (和冷唤醒前的构造之外的时间), 按冷唤醒摊成每次空转秒数; 其中同一实例两次入口之间的空档 (续命, #23241) 按入口记, 余下的回收前尾巴摊成 tailPerCold。纯计算, 不加 CF 请求。
// 与按接口页 (#1504) 同一个常量, 在协议
export const DO_GB = CF_DO_GB;
const HOUR_MS = 3_600_000;
const TOP_HOUR = 3;
const TOP_DAY = 5;
// 续命 (#23241): 入口之间实例没回收的空档按空档前的入口记, 前 10 个
const TOP_KEEP = 10;
// 叠着醒的组合 7 批最多 127 种, 实际一小时十几种; 给全以便按任一组算移出能省多少
const TOP_SETS = 40;
const hourOf = (ms: number) => Math.floor(ms / HOUR_MS) * HOUR_MS;
const isAlarm = (k: string) => /^(\[[^\]]*\] )?alarm\b/.test(k);
const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

export type DurIn = {
  billed: { o: BilledObject; metered: boolean }[];
  // 全部计量小时桶 (含前一天带过来的, 用来认上线那小时)
  hours: CfSqlHour[];
  hourly: CfCoverHour[];
  startHour: number;
  settledAt: number;
  at: number;
  dayEnd: number;
};

function topOf(act: Map<string, { ms: number; c: number }>, n: number): CfDurEntry[] {
  return [...act]
    .map(([entry, x]) => ({ entry, sec: round(x.ms / 1000), cold: x.c, gbs: round((x.ms / 1000) * DO_GB, 2) }))
    .sort((a, b) => b.sec - a.sec || b.cold - a.cold)
    .slice(0, n);
}

/**
 * 每小时: 账单 GB-s, 计量 GB-s, 空转秒, 冷唤醒, setAlarm 写行与闹钟触发次数, 行写残差, 前 3 个时长入口。
 * 合计只拿已结算且整小时都有时长计量的小时 (上线那小时不全, 不算); 前 5 个时长入口拿窗口里全部小时。
 */
// 成批移出账 (#23241): 毫秒表 → 秒表
const secOf = (ms: Record<string, number>) => Object.fromEntries(Object.entries(ms).map(([k, v]) => [k, Math.round(v / 100) / 10]));

export function durationOf({ billed, hours, hourly, startHour, settledAt, at, dayEnd }: DurIn): CfDuration {
  const bill = new Map<number, number>();
  let unmeteredGbs = 0;
  for (const { o, metered } of billed) {
    for (const b of o.buckets ?? []) {
      if (b.at < startHour || b.at > at || b.at >= dayEnd) continue;
      if (!metered) unmeteredGbs += b.d;
      else bill.set(hourOf(b.at), (bill.get(hourOf(b.at)) ?? 0) + b.d);
    }
  }
  const firstAct = Math.min(...hours.filter((h) => h.actMs !== undefined).map((h) => h.at));
  const meter = new Map(hours.filter((h) => h.at >= startHour && h.at < dayEnd).map((h) => [h.at, h]));
  const cover = new Map(hourly.map((h) => [h.at, h]));
  const day = new Map<string, { ms: number; c: number }>();
  const dayKeep = new Map<string, { ms: number; c: number }>();
  const dayHold = new Map<string, { ms: number; c: number }>();
  const daySolo = new Map<string, { ms: number; c: number }>();
  const dayBatch = new Map<string, { ms: number; c: number }>();
  const daySets = new Map<string, { ms: number; c: number }>();
  const out: CfDurHour[] = [];
  for (const t of [...new Set([...bill.keys(), ...meter.keys()])].sort((a, b) => a - b)) {
    const m = meter.get(t);
    const act = new Map(Object.entries(m?.act ?? {}).map(([k, x]) => [k, { ms: x.ms, c: x.c }]));
    for (const [k, x] of act) {
      const d = day.get(k) ?? { ms: 0, c: 0 };
      d.ms += x.ms;
      d.c += x.c;
      day.set(k, d);
    }
    const keep = new Map(Object.entries(m?.keep ?? {}).map(([k, ms]) => [k, { ms, c: 0 }]));
    for (const [k, x] of keep) dayKeep.set(k, { ms: (dayKeep.get(k)?.ms ?? 0) + x.ms, c: 0 });
    const hold = new Map(Object.entries(m?.hold ?? {}).map(([k, ms]) => [k, { ms, c: 0 }]));
    for (const [k, x] of hold) dayHold.set(k, { ms: (dayHold.get(k)?.ms ?? 0) + x.ms, c: 0 });
    const solo = new Map(Object.entries(m?.solo ?? {}).map(([k, ms]) => [k, { ms, c: 0 }]));
    for (const [k, x] of solo) daySolo.set(k, { ms: (daySolo.get(k)?.ms ?? 0) + x.ms, c: 0 });
    const batch = new Map(Object.entries(m?.batch ?? {}).map(([k, ms]) => [k, { ms, c: 0 }]));
    for (const [k, x] of batch) dayBatch.set(k, { ms: (dayBatch.get(k)?.ms ?? 0) + x.ms, c: 0 });
    const sets = new Map(Object.entries(m?.batchSets ?? {}).map(([k, ms]) => [k, { ms, c: 0 }]));
    for (const [k, x] of sets) daySets.set(k, { ms: (daySets.get(k)?.ms ?? 0) + x.ms, c: 0 });
    const keepSec = (m?.keepMs ?? 0) / 1000;
    const billedGbs = bill.get(t) ?? 0;
    const activeSec = (m?.actMs ?? 0) / 1000;
    const idleSec = billedGbs / DO_GB - activeSec;
    const cold = m?.cold ?? 0;
    const c = cover.get(t);
    out.push({
      at: t,
      settled: t + HOUR_MS <= settledAt && t > firstAct,
      billedGbs: round(billedGbs, 2),
      meteredGbs: round(activeSec * DO_GB, 2),
      activeSec: round(activeSec),
      idleSec: round(idleSec),
      cold,
      wakes: m?.wakes ?? 0,
      ...(cold ? { idlePerCold: round(idleSec / cold) } : {}),
      ...(m?.keepMs !== undefined ? { keepSec: round(keepSec), keepTop: topOf(keep, TOP_HOUR), ...(hold.size ? { holdTop: topOf(hold, TOP_KEEP) } : {}), ...(cold ? { tailPerCold: round((idleSec - keepSec) / cold) } : {}) } : {}),
      ...(m?.chainMs !== undefined ? { chainSec: round(m.chainMs / 1000), ...(m.gaps ? { gaps: m.gaps } : {}), saveTop: topOf(solo, TOP_KEEP), ...(batch.size ? { batchTop: topOf(batch, TOP_KEEP) } : {}), ...(sets.size ? { batchSetTop: topOf(sets, TOP_SETS) } : {}) } : {}),
      ...(m?.restMs !== undefined ? { clsSec: secOf(m.soloCls ?? {}), restSec: round(m.restMs / 1000) } : {}),
      alarmW: m?.alarmW ?? 0,
      alarmFires: Object.entries(m?.entries ?? {}).filter(([k]) => isAlarm(k)).reduce((n, [, v]) => n + v, 0),
      blindW: c && c.settled && c.comparable ? c.billedWritten - c.meteredWritten : 0,
      top: topOf(act, TOP_HOUR),
    });
  }
  const done = out.filter((h) => h.settled);
  const sum = (f: (h: CfDurHour) => number) => done.reduce((n, h) => n + f(h), 0);
  const billedGbs = sum((h) => h.billedGbs);
  const meteredGbs = sum((h) => h.meteredGbs);
  const idleSec = sum((h) => h.idleSec);
  const cold = sum((h) => h.cold);
  return {
    gb: DO_GB,
    from: done[0]?.at ?? settledAt,
    to: settledAt,
    billedGbs: round(billedGbs, 2),
    meteredGbs: round(meteredGbs, 2),
    ratio: billedGbs ? meteredGbs / billedGbs : 0,
    idleSec: round(idleSec),
    cold,
    ...(cold ? { idlePerCold: round(idleSec / cold) } : {}),
    unmeteredGbs: round(unmeteredGbs, 2),
    hours: out,
    top: topOf(day, TOP_DAY),
    ...(dayKeep.size ? { keepSec: round(sum((h) => h.keepSec ?? 0)), keepTop: topOf(dayKeep, TOP_KEEP) } : {}),
    ...(dayHold.size ? { holdTop: topOf(dayHold, TOP_KEEP) } : {}),
    ...(daySolo.size ? { chainSec: round(sum((h) => h.chainSec ?? 0)), saveTop: topOf(daySolo, TOP_KEEP), ...(dayBatch.size ? { batchTop: topOf(dayBatch, TOP_KEEP) } : {}), ...(daySets.size ? { batchSetTop: topOf(daySets, TOP_SETS) } : {}) } : {}),
    ...(done.some((h) => h.restSec !== undefined) ? { clsSec: secOf(done.reduce<Record<string, number>>((o, h) => { for (const [k, v] of Object.entries(h.clsSec ?? {})) o[k] = (o[k] ?? 0) + v * 1000; return o; }, {})), restSec: round(sum((h) => h.restSec ?? 0)) } : {}),
    alarm: { w: sum((h) => h.alarmW), fires: sum((h) => h.alarmFires), blindW: sum((h) => h.blindW) },
  };
}
