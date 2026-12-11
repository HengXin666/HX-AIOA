import type { KitTone } from "../kit";

// 主机详情 (#416 #14, 对照安卓 ResHostPage / ResHostTrends) 的纯逻辑: 读数配色, 用量文字, 走势摘要, 心跳统计
const PCT = 100;
const KIB = 1024;
const UNITS = ["B", "KB", "MB", "GB", "TB"] as const;
// CPU / 内存 / 磁盘 到 80% 留意, 到 90% 严重 (同安卓 WARN / HOT); CPU 到 60% 算忙
export const USAGE_WARN = 80;
export const USAGE_HOT = 90;
const CPU_BUSY = 60;
// 在线率低于这里算留意 / 严重 (同安卓 UP_WARN / UP_CRIT)
const UP_WARN = 99;
const UP_CRIT = 95;
// 走势至少这么多点才画
export const MIN_POINTS = 3;
export const DASH = "-";

export const usageTone = (pct?: number): KitTone => (pct === undefined ? "muted" : pct >= USAGE_HOT ? "danger" : pct >= USAGE_WARN ? "warning" : "success");
export const uptimeTone = (pct?: number): KitTone => (pct === undefined ? "muted" : pct < UP_CRIT ? "danger" : pct < UP_WARN ? "warning" : "success");

const one = (n: number) => (Math.round(n * 10) / 10).toFixed(1);

/** 字节 -> "12.3 GB" 这样的一位小数 */
export function bytes(n: number): string {
  let v = n;
  let i = 0;
  while (v >= KIB && i < UNITS.length - 1) {
    v /= KIB;
    i++;
  }
  return `${i === 0 ? String(Math.round(v)) : one(v)} ${UNITS[i]}`;
}

/** KB/s -> "1.2 MB/s"; 没值给 "-" */
export const rateOf = (kbps?: number): string => (kbps === undefined ? DASH : `${bytes(kbps * KIB)}/s`);

/** 已用与总量: { value: "5.2 GB", total: "/ 16.0 GB", free: "还剩 10.8 GB" }; 没总量只给百分比 */
export function usedOf(pct?: number, total?: number): { value: string; total: string; free: string } {
  if (pct === undefined) return { value: DASH, total: "", free: "" };
  if (!total) return { value: `${one(pct)}%`, total: "", free: "" };
  return { value: bytes((total * pct) / PCT), total: `/ ${bytes(total)}`, free: `还剩 ${bytes((total * (PCT - pct)) / PCT)}` };
}

/** CPU 一行说明: "空闲 · 8 核 · 负载 0.6" */
export function cpuNote(cpu?: number, cores?: number, load?: number): string {
  const state = cpu === undefined ? undefined : cpu >= USAGE_HOT ? "高负载" : cpu >= CPU_BUSY ? "忙" : "空闲";
  return [state, cores && `${cores} 核`, load !== undefined && `负载 ${load.toFixed(2)}`].filter(Boolean).join(" · ");
}

/** 已运行多久: "3 天 4 小时" / "5 小时 12 分" / "8 分" */
export function uptimeOf(bootAt: number, now = Date.now()): string {
  const min = Math.max(0, Math.floor((now - bootAt) / 60_000));
  const d = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  if (d) return `${d} 天 ${h} 小时`;
  if (h) return `${h} 小时 ${min % 60} 分`;
  return `${min} 分`;
}

export type TrendSum = { last: number; avg: number; peak: number; low: number };

/** 走势摘要; 有效点不够 MIN_POINTS 个时没有 */
export function trendOf(values: readonly number[]): TrendSum | null {
  const v = values.filter(Number.isFinite);
  if (v.length < MIN_POINTS) return null;
  return { last: v[v.length - 1]!, avg: v.reduce((a, b) => a + b, 0) / v.length, peak: Math.max(...v), low: Math.min(...v) };
}

export type BeatState = "up" | "slow" | "down" | "none";
const BEAT: Record<string, BeatState> = { g: "up", y: "slow", r: "down" };
export const BEAT_LABEL: Record<BeatState, string> = { up: "正常", slow: "延迟大", down: "失联", none: "无数据" };

/** 心跳串 -> 每格状态与在线率 (服务端给了 avail 用它, 否则按有数据的格子算) */
export function beatsOf(beats: string | undefined, avail?: number): { cells: BeatState[]; up?: number; count: Record<BeatState, number> } {
  const cells = [...(beats ?? "")].map((c) => BEAT[c] ?? "none");
  const count: Record<BeatState, number> = { up: 0, slow: 0, down: 0, none: 0 };
  for (const c of cells) count[c]++;
  const known = cells.length - count.none;
  return { cells, count, up: avail ?? (known ? (count.up * PCT) / known : undefined) };
}
