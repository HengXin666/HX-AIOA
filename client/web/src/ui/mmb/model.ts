import type { MmbCat, MmbRunState } from "@hx-aioa/protocol";
import { useEffect, useState, useSyncExternalStore } from "react";
import { LOCALE } from "../../core/constants";
import { mmb, type WatchRow } from "../../core/mmb";

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
// 采集中却超过这么久没有进展, 可能被限流或登录失效了
export const STALE_MS = HOUR;
export const PERCENT = 100;
export const CAT_NONE = "none";
export const MUTED = "text-xs text-muted-foreground";

export const CAT_LABEL: Record<MmbCat, string> = { phone: "手机", ssd: "固态", ram: "内存", hdd: "硬盘", gpu: "显卡", cpu: "处理器", other: "其他" };
export const RUN_LABEL: Record<MmbRunState, string> = { running: "采集中", idle: "空闲", error: "出错" };
export const RUN_DOT = { running: "info", idle: "muted", error: "destructive" } as const;

export const useMmb = () => useSyncExternalStore((fn) => mmb.changed.on(fn), mmb.snapshot);

/** 每 step 毫秒走一次的现在; 只在挂着时计时。 */
export function useClock(step: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), step);
    return () => clearInterval(id);
  }, [step]);
  return now;
}

export const yuan = (p: number) => `¥${p.toLocaleString(LOCALE, { maximumFractionDigits: 2 })}`;
export const clock = (ts: number) => new Date(ts).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
export const day = (ts: number) => new Date(ts).toLocaleDateString(LOCALE, { month: "numeric", day: "numeric" });
export const dayTime = (ts: number) => new Date(ts).toLocaleString(LOCALE, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

/** 精确到秒的 "多久前": 头部进度每秒刷新用。 */
export function agoSec(ts: number, now: number): string {
  const s = Math.max(0, Math.floor((now - ts) / SECOND));
  if (s < 60) return `${s} 秒前`;
  if (s < 3600) return `${Math.floor(s / 60)} 分 ${s % 60} 秒前`;
  return `${Math.floor(s / 3600)} 小时 ${Math.floor((s % 3600) / 60)} 分前`;
}

/** 距离某个将来时刻还有多久。 */
export function inTime(ts: number, now: number): string {
  const m = Math.round((ts - now) / MINUTE);
  if (m <= 0) return "随时开始";
  return m < 60 ? `${m} 分钟后` : `${Math.floor(m / 60)} 小时 ${m % 60} 分后`;
}

export const price = (r: WatchRow) => r.snap?.best?.p;
export const dropped = (r: WatchRow) => price(r) !== undefined && r.snap?.prev !== undefined && price(r)! < r.snap.prev;
export const hitTarget = (r: WatchRow) => price(r) !== undefined && r.w.target !== undefined && price(r)! <= r.w.target;
/** 相对上一次的变化比例, 跌为正; 没有可比的给 0。 */
export function dropRatio(r: WatchRow): number {
  const p = price(r);
  const prev = r.snap?.prev;
  return p === undefined || !prev ? 0 : (prev - p) / prev;
}

/** 到价的在前, 再按跌幅从大到小, 最后按名称。 */
export const sortRows = (rows: WatchRow[]) =>
  [...rows].sort((a, b) => Number(hitTarget(b)) - Number(hitTarget(a)) || dropRatio(b) - dropRatio(a) || a.w.title.localeCompare(b.w.title, LOCALE));

/** "a, b c" 拆成词表; 空就不带。 */
export const splitWords = (s: string): string[] | undefined => {
  const ws = s.split(/[,\uFF0C;\s]+/).map((x) => x.trim()).filter(Boolean);
  return ws.length ? ws : undefined;
};
