import type { MetroFix, MetroPhase } from "@hx-aioa/protocol";
import { BOARD_GRACE_SEC, DWELL_IN_SEC, LOST_ACC_M, MAX_ACC_M, NEAR_M, PRESSURE_DROP_HPA, SEC } from "./constants";
import { meters } from "./network";

export type Spot = { name: string; lat: number | null; lon: number | null };
/** 判断状态: 阶段, 进入该阶段的时刻, 进站前的气压基线, 沿途走到第几站 (path 下标)。 */
export type LocState = { phase: MetroPhase; since: number; base?: number; idx: number };
/** path 是这趟沿途的车站 (起点, 换乘站, 终点都在里面), waitSec 是起点的期望等车。 */
export type LocCtx = { path: Spot[]; waitSec: number };

// 判断 "在 A 还是在 B" 时, 离站多远以内才算 (米): 只是在站附近也认
const SIDE_M = 2_000;

const dist = (f: MetroFix, s: Spot): number | null => (f.lat === undefined || f.lon === undefined || s.lat === null || s.lon === null ? null : meters(f.lat, f.lon, s.lat, s.lon));
const radius = (f: MetroFix) => NEAR_M + Math.min(f.acc ?? 0, MAX_ACC_M);
export const isNear = (f: MetroFix, s: Spot): boolean => {
  const d = dist(f, s);
  return d !== null && d <= radius(f);
};
const lost = (f: MetroFix) => f.lat === undefined || (f.acc ?? 0) >= LOST_ACC_M;

/** 离哪一站最近 (在附近才算), 从 from 往后找, 返回 path 下标或 -1。 */
function nearestAlong(f: MetroFix, path: Spot[], from: number): number {
  let best = -1;
  let bestD = Infinity;
  for (let i = Math.max(0, from); i < path.length; i++) {
    const d = dist(f, path[i]!);
    if (d !== null && d <= radius(f) && d < bestD) [best, bestD] = [i, d];
  }
  return best;
}

/** 常用路线开始时你在哪头: 离 A 近返回 "a", 离 B 近返回 "b", 都远或没坐标返回 null。 */
export function whichSide(f: MetroFix | undefined, a: Spot, b: Spot): "a" | "b" | null {
  if (!f) return null;
  const da = dist(f, a);
  const db = dist(f, b);
  if (da === null || db === null || Math.min(da, db) > SIDE_M) return null;
  return da <= db ? "a" : "b";
}

const to = (s: LocState, phase: MetroPhase, at: number, more: Partial<LocState> = {}): LocState => ({ ...s, ...more, phase, since: at });

/**
 * 吃一次上报, 推进阶段。信号: 离站距离, 定位丢失 (进了地下), 气压升高, 上报方给的运动状态与 "在地下"。
 * 只往前走不回退; 判断不了就保持原样, 由行程按时间推进 (见 trips.ts)。
 */
export function step(s: LocState, f: MetroFix, c: LocCtx, now: number): LocState {
  const last = c.path.length - 1;
  const origin = c.path[0]!;
  const dest = c.path[last]!;
  const along = nearestAlong(f, c.path, Math.max(1, s.idx));
  const stay = (now - s.since) / SEC;
  switch (s.phase) {
    case "pending":
      if (isNear(f, dest)) return to(s, "near_dest", now, { idx: last });
      if (along > 0) return to(s, "riding", now, { idx: along });
      return isNear(f, origin) ? to(s, "near_origin", now, { idx: 0, ...(f.pressure !== undefined ? { base: f.pressure } : {}) }) : s;
    case "near_origin": {
      if (f.motion === "vehicle" || along > 0) return to(s, "riding", now, { idx: Math.max(along, 0) });
      const dropped = f.pressure !== undefined && s.base !== undefined && f.pressure - s.base >= PRESSURE_DROP_HPA;
      if (f.underground === true || dropped || lost(f) || stay >= DWELL_IN_SEC) return to(s, "in_station", now);
      return s;
    }
    case "in_station":
      if (f.motion === "vehicle" || along > 0) return to(s, "riding", now, { idx: Math.max(along, 0) });
      return lost(f) && stay > c.waitSec + BOARD_GRACE_SEC ? to(s, "riding", now) : s;
    case "riding":
      if (along === last || isNear(f, dest)) return to(s, "near_dest", now, { idx: last });
      return along > s.idx ? { ...s, idx: along } : s;
    case "near_dest":
      if (f.underground === false || (!lost(f) && (f.motion === "walk" || f.motion === "still")) || stay >= DWELL_IN_SEC) return to(s, "arrived", now);
      return s;
    default:
      return s;
  }
}

export const initial = (now: number): LocState => ({ phase: "pending", since: now, idx: 0 });
