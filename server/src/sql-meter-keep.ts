import { CF_SQL_OTHER, type CfSqlHour } from "@hx-aioa/protocol";
import { ChainTally } from "./sql-meter-chain";
import { holds as defaultHolds, type HoldTally } from "./sql-meter-hold";
// 续命归因 (#23241): CF 按 DO 在内存里的墙钟计时长, 入口之间实例没被回收的空档也计; 计量原先只记入口自身耗时, 空档 (约八成) 无主。
// 同一实例里, 没有入口在跑时到下一个入口开始的空档记到空档前最后结束的入口名下 (是它让 DO 撑到下一个); 实例回收后内存清零, 跨实例的不计。
// 实例最后一个入口之后到回收的尾巴运行时看不到, 报表按 账单 − 活跃 − 续命 ÷ 冷唤醒 估每次回收前尾巴。

const HOUR_MS = 3_600_000;
const MAX_KEEP = 48;
// 不可休眠的 DO 空闲 70–140 秒回收; 空档超过这个上限的只算到上限
export const KEEP_CAP_MS = 150_000;

export class KeepTally {
  private inflight = 0;
  private lastEnd = 0;
  private lastEntry = "";
  private readonly byHour = new Map<number, Map<string, number>>();
  // 同一段空档按持有者 (#1789): 当时挂着的定时器 / 出站 I/O, 没有挂起的记 idle
  private readonly holdHour = new Map<number, Map<string, number>>();
  // 出站 I/O 持有者再按调用链细分 (#1985): 键 "fetch:主机 @ 调用链", 只是 hold 里 fetch 项的拆分, 不改 hold
  private readonly siteHour = new Map<number, Map<string, number>>();
  // 链式空档与边际可省 (#1800)
  private readonly chain = new ChainTally();

  constructor(private readonly holds: Pick<HoldTally, "split"> = defaultHolds) {}

  /** 一个入口开始: 此前没有入口在跑就把空档记给上一个结束的入口。 */
  enter(t0: number): void {
    if (this.inflight++ !== 0 || !this.lastEnd || t0 <= this.lastEnd) return;
    const end = Math.min(t0, this.lastEnd + KEEP_CAP_MS);
    this.add(this.byHour, this.lastEntry, this.lastEnd, end);
    for (const s of this.holds.split(this.lastEnd, end)) {
      this.add(this.holdHour, s.label, s.t0, s.t1);
      if (s.site) this.add(this.siteHour, `${s.label} @ ${s.site}`, s.t0, s.t1);
    }
  }

  /** 一个入口跑完 (名字按改名后的)。 */
  leave(entry: string, t1: number, t0 = t1): void {
    this.chain.add(entry, t0, t1);
    this.inflight = Math.max(0, this.inflight - 1);
    if (t1 >= this.lastEnd) [this.lastEnd, this.lastEntry] = [t1, entry];
  }

  private add(into: Map<number, Map<string, number>>, entry: string, a: number, b: number): void {
    for (let t = a; t < b; ) {
      const h = Math.floor(t / HOUR_MS) * HOUR_MS;
      const e = Math.min(b, h + HOUR_MS);
      const m = into.get(h) ?? into.set(h, new Map()).get(h)!;
      m.set(entry, (m.get(entry) ?? 0) + (e - t));
      t = e;
    }
  }

  /** 并进小时桶: keep 按入口 (毫秒, 超过 MAX_KEEP 个入口时最轻的并进"其他", #1825), keepMs 是这小时的续命合计; 并完清零。 */
  into(hours: Record<string, CfSqlHour>, now = Date.now()): void {
    this.chain.into(hours, now);
    for (const [at, m] of this.byHour) {
      const hour = (hours[at] ??= { at, wakes: 0, rowsRead: 0, rowsWritten: 0, entries: {}, rows: [] });
      const keep = (hour.keep ??= {});
      for (const [e, n] of m) {
        keep[e] = (keep[e] ?? 0) + n;
        hour.keepMs = (hour.keepMs ?? 0) + n;
      }
      capKeep(keep);
    }
    for (const [at, m] of this.holdHour) {
      const hold = ((hours[at] ??= { at, wakes: 0, rowsRead: 0, rowsWritten: 0, entries: {}, rows: [] }).hold ??= {});
      for (const [e0, n] of m) {
        const e = hold[e0] !== undefined || Object.keys(hold).length < MAX_KEEP ? e0 : CF_SQL_OTHER;
        hold[e] = (hold[e] ?? 0) + n;
      }
    }
    for (const [at, m] of this.siteHour) {
      const site = ((hours[at] ??= { at, wakes: 0, rowsRead: 0, rowsWritten: 0, entries: {}, rows: [] }).holdSite ??= {});
      for (const [e0, n] of m) {
        const e = site[e0] !== undefined || Object.keys(site).length < MAX_KEEP ? e0 : CF_SQL_OTHER;
        site[e] = (site[e] ?? 0) + n;
      }
    }
    this.byHour.clear();
    this.holdHour.clear();
    this.siteHour.clear();
  }
}

/** 具名入口超过上限时把续命最少的整份并进其他 (#1825), 同活跃的 capAct。 */
export function capKeep(keep: Record<string, number>, max = MAX_KEEP): void {
  const named = Object.keys(keep).filter((k) => k !== CF_SQL_OTHER);
  if (named.length <= max) return;
  for (const k of named.sort((a, b) => keep[a]! - keep[b]!).slice(0, named.length - max)) {
    keep[CF_SQL_OTHER] = (keep[CF_SQL_OTHER] ?? 0) + keep[k]!;
    delete keep[k];
  }
}
