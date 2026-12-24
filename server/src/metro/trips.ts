import type { LiveInfo, MetroPhase, MetroPlan } from "@hx-aioa/protocol";
import { waitText } from "./arrivals";
import { ARRIVE_AHEAD_MS, MIN_MS, SEC, TZ_MIN } from "./constants";
import type { LocState, Spot } from "./locate";
import type { Network } from "./network";

/**
 * 一趟行程: 计划, 沿途车站与预计时刻, 位置判断状态, 晚了多少 (shift, 毫秒, 由位置上报校正)。
 * 还没到站时 (pending) plan 是能赶上的第一班, alts 是再往后的几班; walk 是走到起点站要多久 (毫秒), 用来算几点出门;
 * rung 是已经响过 "该出门了" 的那一班的上车时刻 (同一班只响一次)。
 */
export type Trip = {
  id: string;
  route?: string;
  why: "manual" | "schedule";
  started: number;
  plan: MetroPlan;
  alts?: MetroPlan[];
  walk?: number;
  rung?: number;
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

/**
 * 没有位置上报时按时刻推进: 到上车时刻算上车, 快到时提醒, 过了到达时刻算到了。
 * 还在出发前 (pending, 人可能还在家) 不按时刻推进: 等围栏上报进站, 或在通知里点 "已上车"; 错过的班由行程往后滚。
 */
export function byTime(t: Trip, now: number): MetroPhase {
  const p = t.loc.phase;
  if (p === "pending") return p;
  const board = (t.plan.legs[0]?.board ?? t.plan.depart) + t.shift;
  const end = eta(t);
  if (p === "arrived") return p;
  if (now >= end + ARRIVE_AHEAD_MS) return "arrived";
  if (now >= end - ARRIVE_AHEAD_MS) return "near_dest";
  if ((p === "near_origin" || p === "in_station") && now >= board) return "riding";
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

export const WAITING: MetroPhase[] = ["pending", "near_origin", "in_station"];
export const boardAt = (t: Trip, p: MetroPlan = t.plan) => (p.legs[0]?.board ?? p.depart) + t.shift;
/** 几点出门: 上车时刻减去走到站的时间; 没设步行时间返回 null。 */
export const leaveAt = (t: Trip, p: MetroPlan = t.plan): number | null => (t.walk ? boardAt(t, p) - t.walk : null);
/** 出发前可选的几班, 第一班在前。 */
export const options = (t: Trip): MetroPlan[] => [t.plan, ...(t.alts ?? [])];

/** 实时通知的进度: 沿途第几站 / 共几站; 出发前倒计时到出门 (没设步行就到上车), 等车时到上车, 上车后到到达。 */
export function liveOf(t: Trip, now: number): LiveInfo {
  const ongoing = t.loc.phase !== "arrived";
  const board = boardAt(t);
  const leave = t.loc.phase === "pending" ? leaveAt(t) : null;
  const max = Math.max(1, t.path.length - 1);
  const until = leave !== null && leave > now ? leave : WAITING.includes(t.loc.phase) && board > now ? board : eta(t);
  return { ongoing, progress: { value: ongoing ? Math.min(idxNow(t, now), max) : max, max }, ...(ongoing ? { until } : {}) };
}

const CIRCLED = ["①", "②", "③", "④", "⑤"];

/** 一班的一行: 几点出门 (设了步行), 几点上车, 几点到。 */
function optionLine(t: Trip, p: MetroPlan, i: number): string {
  const leave = leaveAt(t, p);
  const parts = [...(leave !== null ? [`${clock(leave)} 出门`] : []), `${clock(boardAt(t, p))} 上车`, `${clock(p.arrive + t.shift)} 到`];
  return `${CIRCLED[i] ?? `${i + 1}.`} ${parts.join(" · ")}`;
}

/** 走法一行: 第一段的线路与方向, 再列每次换乘。 */
function wayLine(p: MetroPlan): string {
  const [first, ...rest] = p.legs;
  const xfers = rest.map((l) => `${l.from} 换 ${l.lineName} (往${l.toward})`);
  return [`${first!.lineName} 往${first!.toward}`, ...xfers].join(", ");
}

/** 通知文字 (纯文本, 不用 Markdown): 标题一句话, 正文几行; 同一趟行程一直覆盖同一条消息。 */
export function render(net: Network, t: Trip, now: number): { title: string; text: string } {
  const p = t.plan;
  const end = eta(t);
  const head = `${p.from} → ${p.to}`;
  const xfer = (idx: number) => {
    const l = nextTransfer(net, t, idx);
    return l ? `\n换乘: ${l.from} 换 ${l.lineName} (往${l.toward}), 约 ${mins(net.transferSec * SEC)} 分钟` : "";
  };
  const guess = p.legs[0]!.confidence === "live" ? "" : "\n到站时间按发车间隔估算";
  switch (t.loc.phase) {
    case "pending": {
      const leave = leaveAt(t);
      const title = leave !== null ? `${clock(leave)} 出门 · ${head}` : `${head} · ${clock(boardAt(t))} 上车`;
      const lines = options(t).map((o, i) => optionLine(t, o, i));
      return { title, text: `${wayLine(p)}\n${lines.join("\n")}${guess}` };
    }
    case "near_origin":
    case "in_station": {
      const where = t.loc.phase === "near_origin" ? `已到 ${p.from} 附近` : `已进 ${p.from} 站`;
      const waits = options(t).map((o) => `${waitText(Math.max(0, boardAt(t, o) - now) / SEC)} (${clock(boardAt(t, o))}, ${clock(o.arrive + t.shift)} 到)`);
      return { title: `${where} · ${clock(end)} 到`, text: `${wayLine(p)}\n下一班约 ${waits[0]}${waits.length > 1 ? `\n再往后: ${waits.slice(1).join(", ")}` : ""}${guess}` };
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

/**
 * 下一个该看一眼的时刻: 出发前是出门时刻 (响一次) 与第一班开走 (往后滚一班);
 * 之后是上车, 每个换乘站, 沿途每站, 快到, 到达; 都过了返回 null。
 * 沿途每站也排一次, 界面与常驻通知的 "到哪站" 靠它推进, 不靠客户端定时拉 (#1189)。
 */
export function nextTick(t: Trip, now: number): number | null {
  const board = boardAt(t);
  if (t.loc.phase === "pending") {
    const leave = leaveAt(t);
    const marks = [...(leave !== null && t.rung !== board ? [leave] : []), board].filter((x) => x > now + SEC);
    return marks.length ? Math.min(...marks) : now + MIN_MS;
  }
  const end = eta(t);
  const xfers = t.plan.legs.slice(1).map((l) => l.board + t.shift - MIN_MS);
  const stops = t.times.slice(1).map((x) => x + t.shift);
  const marks = [board, ...xfers, ...stops, end - ARRIVE_AHEAD_MS, end + ARRIVE_AHEAD_MS].filter((x) => x > now + SEC);
  return marks.length ? Math.min(...marks) : null;
}
