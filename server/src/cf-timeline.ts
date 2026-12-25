import type { CfBucket, CfProduct, CfProjection, CfSeries, CfTimeline } from "@hx-aioa/protocol";
import { CF_BUCKET_MS } from "@hx-aioa/protocol";

// CF 额度按时段 (#215) 的纯计算: 分桶, 累计, 按满载推算 (#1504); 取数在 api-cf-timeline.ts。
export const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const DIGITS = 100;
const RATIO_DIGITS = 10_000;

/** 一行 GraphQL 结果: t 是桶的起点 (ISO), v 是值, id 是存量类按库分组时的库 id。 */
export type Row = { t: string; v: number; id?: string };
export type SeriesMeta = { key: string; product: CfProduct; label: string; unit: string; limit?: number };
export type Frame = { start: number; resetAt: number; bucketMs: number; count: number; now: number; elapsed: number };

const round = (v: number) => Math.round(v * DIGITS) / DIGITS;

/** 今天 (UTC 日) 的时间框: 桶数, 已走到第几桶 (elapsed = 当前桶序号 + 1)。 */
export function frameOf(bucket: CfBucket, now: number): Frame {
  const bucketMs = CF_BUCKET_MS[bucket];
  const start = Math.floor(now / DAY_MS) * DAY_MS;
  const count = DAY_MS / bucketMs;
  const elapsed = Math.min(count, Math.floor((now - start) / bucketMs) + 1);
  return { start, resetAt: start + DAY_MS, bucketMs, count, now, elapsed };
}

const indexOf = (f: Frame, t: string) => Math.floor((Date.parse(t) - f.start) / f.bucketMs);

/** 增量类: 落在同一桶的行相加; 只保留今天已走过的桶。 */
export function sumBuckets(rows: Row[], f: Frame): number[] {
  const out = new Array<number>(f.elapsed).fill(0);
  for (const r of rows) {
    const i = indexOf(f, r.t);
    if (i >= 0 && i < f.elapsed) out[i] = out[i]! + r.v;
  }
  return out.map(round);
}

/** 存量类: 每个库每桶取最大值, 空桶沿用该库上一桶, 再把各库相加。 */
export function levelBuckets(rows: Row[], f: Frame): number[] {
  const byId = new Map<string, (number | undefined)[]>();
  for (const r of rows) {
    const i = indexOf(f, r.t);
    if (i < 0 || i >= f.elapsed) continue;
    const id = r.id ?? "";
    const arr = byId.get(id) ?? new Array<number | undefined>(f.elapsed).fill(undefined);
    arr[i] = Math.max(arr[i] ?? 0, r.v);
    byId.set(id, arr);
  }
  const out = new Array<number>(f.elapsed).fill(0);
  for (const arr of byId.values()) {
    let last = arr.find((v) => v !== undefined) ?? 0;
    arr.forEach((v, i) => {
      if (v !== undefined) last = v;
      out[i] = out[i]! + last;
    });
  }
  return out;
}

export function cumulate(points: number[]): number[] {
  let n = 0;
  return points.map((p) => (n = round(n + p)));
}

/** 今天最忙一桶的速度 (每毫秒): 收完的桶与当前桶已有的量取最大, 只有当前桶时按它已走的时长算; 空闲的桶不拉低 (#1504 满载口径)。 */
export function busiestRate(points: number[], f: Frame): number {
  const cur = f.elapsed - 1;
  if (cur > 0) return Math.max(0, ...points.slice(0, cur + 1)) / f.bucketMs;
  const span = f.now - (f.start + cur * f.bucketMs);
  return span > 0 ? (points[cur] ?? 0) / span : 0;
}

/** 按今天最忙一桶的速度 (满载) 推到日末; 已超额时 overAt 是累计越过额度的那一刻 (桶内按比例插值)。 */
export function project(points: number[], cum: number[], f: Frame, limit?: number): { projection: CfProjection; projected: (number | null)[] } {
  const total = cum.at(-1) ?? 0;
  const cur = f.elapsed - 1;
  const rate = busiestRate(points, f);
  const endOfDay = round(total + rate * (f.resetAt - f.now));
  const projection: CfProjection = { perHour: round(rate * HOUR_MS), endOfDay };
  if (limit) {
    projection.ratio = Math.round((endOfDay / limit) * RATIO_DIGITS) / RATIO_DIGITS;
    if (total >= limit) {
      const i = cum.findIndex((c) => c >= limit);
      const before = i > 0 ? cum[i - 1]! : 0;
      const at = f.start + i * f.bucketMs + (points[i] ? ((limit - before) / points[i]!) * f.bucketMs : 0);
      projection.over = true;
      projection.overAt = Math.min(f.now, Math.round(at));
    } else if (endOfDay >= limit && rate > 0) {
      projection.overAt = Math.round(f.now + (limit - total) / rate);
    }
  }
  const projected = Array.from({ length: f.count }, (_, i) => {
    if (i < cur) return null;
    if (i === cur) return total;
    return round(total + rate * (f.start + (i + 1) * f.bucketMs - f.now));
  });
  return { projection, projected };
}

export function sumSeries(m: SeriesMeta, rows: Row[], f: Frame): CfSeries {
  const points = sumBuckets(rows, f);
  const cumulative = cumulate(points);
  const { projection, projected } = project(points, cumulative, f, m.limit);
  return { ...m, kind: "sum", total: cumulative.at(-1) ?? 0, points, cumulative, projected, projection };
}

export function levelSeries(m: SeriesMeta, rows: Row[], f: Frame, empty: string): CfSeries {
  if (!rows.length) return { ...m, kind: "level", unavailable: empty };
  const points = levelBuckets(rows, f);
  return { ...m, kind: "level", total: points.at(-1) ?? 0, points };
}

export function timelineOf(bucket: CfBucket, f: Frame, series: CfSeries[]): CfTimeline {
  return { bucket, bucketMs: f.bucketMs, start: f.start, resetAt: f.resetAt, count: f.count, at: f.now, series };
}
