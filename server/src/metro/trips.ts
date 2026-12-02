import type { LiveInfo, MetroPhase, MetroPlan } from "@hx-aioa/protocol";
import { waitText } from "./arrivals";
import { ARRIVE_AHEAD_MS, MIN_MS, SEC, TZ_MIN } from "./constants";
import type { LocState, Spot } from "./locate";
import type { Network } from "./network";

/** 一趟行程: 计划, 沿途车站与预计时刻, 位置判断状态, 晚了多少 (shift, 毫秒, 由位置上报校正)。 */
export type Trip = {
  id: string;
  route?: string;
  why: "manual" | "schedule";
  started: number;
  plan: MetroPlan;
  path: number[];
  times: number[];
  loc: LocState;
  shift: number;
  noticeAt: number;
  text: string;
};

const pad = (n: number) => String(n).padStart(2, "0");
export const clock = (ts: number) => {
  const d = new Date(ts + TZ_MIN * MIN_MS);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};
const mins = (ms: number) => Math.max(0, Math.round(ms / MIN_MS));

export const spots = (net: Network, t: Trip): Spot[] => t.path.map((i) => net.stations[i]!);
export const eta = (t: Trip) => t.plan.arrive + t.shift;

/** 到了沿途第 idx 站: 按实际时刻校正晚了多少。 */
export function observe(t: Trip, idx: number, now: number): void {
  const want = t.times[idx];
  if (want !== undefined) t.shift = now - want;
}

/** 没有位置上报时按时刻推进: 到上车时刻算上车, 快到时提醒, 过了到达时刻算到了。 */
export function byTime(t: Trip, now: number): MetroPhase {
  const p = t.loc.phase;
  const board = (t.plan.legs[0]?.board ?? t.plan.depart) + t.shift;
  const end = eta(t);
  if (p === "arrived") return p;
  if (now >= end + ARRIVE_AHEAD_MS) return "arrived";
  if (now >= end - ARRIVE_AHEAD_MS) return "near_dest";
  if ((p === "pending" || p === "near_origin" || p === "in_station") && now >= board) return "riding";
  return p;
}

/** 按时刻估计现在大约在沿途第几站 (位置给过更靠后的就用位置的)。 */
export function idxNow(t: Trip, now: number): number {
  let i = 0;
  while (i + 1 < t.times.length && t.times[i + 1]! + t.shift <= now) i++;
  return Math.max(i, t.loc.idx);
}

// 下一个要换乘的段 (上车站在当前位置之后)
function nextTransfer(net: Network, t: Trip, idx: number) {
  const here = net.stations[t.path[idx]!]!.name;
  const passed = new Set(t.path.slice(0, idx).map((i) => net.stations[i]!.name));
  return t.plan.legs.slice(1).find((l) => !passed.has(l.from) || l.from === here);
}

/** 实时通知的进度: 沿途第几站 / 共几站; 上车前倒计时到上车, 上车后倒计时到到达。 */
export function liveOf(t: Trip, now: number): LiveInfo {
  const ongoing = t.loc.phase !== "arrived";
  const waiting = t.loc.phase === "pending" || t.loc.phase === "near_origin" || t.loc.phase === "in_station";
  const board = (t.plan.legs[0]?.board ?? t.plan.depart) + t.shift;
  const max = Math.max(1, t.path.length - 1);
  return { ongoing, progress: { value: ongoing ? Math.min(idxNow(t, now), max) : max, max }, ...(ongoing ? { until: waiting && board > now ? board : eta(t) } : {}) };
}

/** 通知文字: 标题一句话, 正文两三行; 同一趟行程一直覆盖同一条消息。 */
export function render(net: Network, t: Trip, now: number): { title: string; text: string } {
  const p = t.plan;
  const first = p.legs[0]!;
  const end = eta(t);
  const head = `${p.from} → ${p.to}`;
  const xfer = (idx: number) => {
    const l = nextTransfer(net, t, idx);
    return l ? `\n换乘: ${l.from} 换 ${l.lineName} (往${l.toward}), 约 ${mins(net.transferSec * SEC)} 分钟` : "";
  };
  const guess = first.confidence === "live" ? "" : " (估)";
  switch (t.loc.phase) {
    case "pending":
      return { title: `${head} · ${clock(end)} 到`, text: `🚇 ${first.lineName} 往${first.toward}, 约 ${clock(first.board + t.shift)} 上车${guess}\n预计 ${clock(end)} 到 ${p.to}, 全程 ${mins(end - first.board)} 分钟${xfer(0)}` };
    case "near_origin":
    case "in_station": {
      const wait = Math.max(0, first.board + t.shift - now);
      const where = t.loc.phase === "near_origin" ? `已到 ${p.from} 附近` : `已进 ${p.from} 站`;
      return { title: `${where} · ${clock(end)} 到`, text: `${where}, ${first.lineName} 往${first.toward} 下一班约 ${waitText(wait / SEC)}${guess}\n预计 ${clock(end)} 到 ${p.to}${xfer(0)}` };
    }
    case "riding": {
      const idx = idxNow(t, now);
      const left = t.path.length - 1 - idx;
      const next = net.stations[t.path[Math.min(idx + 1, t.path.length - 1)]!]!.name;
      return { title: `车上 · 还有 ${left} 站 · ${clock(end)} 到`, text: `下一站 ${next}, 还有 ${left} 站到 ${p.to}\n预计 ${clock(end)} 到达${xfer(idx)}` };
    }
    case "near_dest":
      return { title: `快到了 · ${p.to}`, text: `下一站 ${p.to} 下车, 预计 ${clock(end)} 到达。` };
    default:
      return { title: `已到达 ${p.to}`, text: `已到达 ${p.to}, 用时 ${mins(now - t.started)} 分钟。` };
  }
}

/** 下一个该看一眼的时刻: 上车, 每个换乘站, 快到, 到达; 都过了返回 null。 */
export function nextTick(t: Trip, now: number): number | null {
  const board = (t.plan.legs[0]?.board ?? t.plan.depart) + t.shift;
  const end = eta(t);
  const xfers = t.plan.legs.slice(1).map((l) => l.board + t.shift - MIN_MS);
  const marks = [board, ...xfers, end - ARRIVE_AHEAD_MS, end + ARRIVE_AHEAD_MS].filter((x) => x > now + SEC);
  return marks.length ? Math.min(...marks) : null;
}
