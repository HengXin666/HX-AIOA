import { CF_SQL_OTHER, type CfSqlHour } from "@hx-aioa/protocol";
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

  /** 一个入口开始: 此前没有入口在跑就把空档记给上一个结束的入口。 */
  enter(t0: number): void {
    if (this.inflight++ === 0 && this.lastEnd && t0 > this.lastEnd) this.add(this.lastEntry, this.lastEnd, Math.min(t0, this.lastEnd + KEEP_CAP_MS));
  }

  /** 一个入口跑完 (名字按改名后的)。 */
  leave(entry: string, t1: number): void {
    this.inflight = Math.max(0, this.inflight - 1);
    if (t1 >= this.lastEnd) [this.lastEnd, this.lastEntry] = [t1, entry];
  }

  private add(entry: string, a: number, b: number): void {
    for (let t = a; t < b; ) {
      const h = Math.floor(t / HOUR_MS) * HOUR_MS;
      const e = Math.min(b, h + HOUR_MS);
      const m = this.byHour.get(h) ?? this.byHour.set(h, new Map()).get(h)!;
      m.set(entry, (m.get(entry) ?? 0) + (e - t));
      t = e;
    }
  }

  /** 并进小时桶: keep 按入口 (毫秒, 超过 MAX_KEEP 个入口的并进"其他"), keepMs 是这小时的续命合计; 并完清零。 */
  into(hours: Record<string, CfSqlHour>): void {
    for (const [at, m] of this.byHour) {
      const hour = (hours[at] ??= { at, wakes: 0, rowsRead: 0, rowsWritten: 0, entries: {}, rows: [] });
      const keep = (hour.keep ??= {});
      for (const [e0, n] of m) {
        const e = keep[e0] !== undefined || Object.keys(keep).length < MAX_KEEP ? e0 : CF_SQL_OTHER;
        keep[e] = (keep[e] ?? 0) + n;
        hour.keepMs = (hour.keepMs ?? 0) + n;
      }
    }
    this.byHour.clear();
  }
}
