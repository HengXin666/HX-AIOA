import type { HostCard } from "@hx-aioa/protocol";
import type { KitTone } from "../kit";
import { isLegacy, isStale } from "../../core/probe-version";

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

// 主机墙 (#167, 探针样式: 行 / 卡片 / 表格三种排法共用一套状态语言) 的界面切点; 插件与内部源码按这些 id 包皮
export const HOST_POINT = {
  summary: "ui.res.hosts.summary",
  row: "ui.res.hosts.row",
  card: "ui.res.hosts.card",
  table: "ui.res.hosts.table",
  look: "ui.res.hosts.look",
} as const;

/** 一台主机的读数 (实时推送优先, 没到时是最后快照); 字段同协议 FIELD_* */
export type HostVals = { cpu?: number; mem?: number; disk?: number; load?: number; rx?: number; tx?: number; temp?: number };
export type HostState = "online" | "offline" | "empty";
export type ProbeKind = "current" | "stale" | "legacy" | "unknown";
export type AlertField = "cpu" | "mem" | "disk";
export type HostAlert = { field: AlertField; pct: number; tone: "warning" | "danger" };
export type HostFace = { state: HostState; probe: { kind: ProbeKind; text: string }; alerts: HostAlert[] };
const ALERT_FIELDS: readonly AlertField[] = ["cpu", "mem", "disk"];
export const ALERT_LABEL: Record<AlertField, string> = { cpu: "CPU", mem: "内存", disk: "磁盘" };
export const PROBE_TONE: Record<ProbeKind, KitTone> = { current: "success", stale: "warning", legacy: "danger", unknown: "muted" };

/** 探针版本: 最新写 "v18", 旧版写 "v13 可更新", 还不报版本的早期探针写 "旧版探针", 还没报过主机信息写 "-" */
export function probeOf(h: HostCard): HostFace["probe"] {
  if (isStale(h)) return { kind: "stale", text: `v${h.info.pv} 可更新` };
  if (isLegacy(h)) return { kind: "legacy", text: "旧版探针" };
  if (h.info.pv === undefined) return { kind: "unknown", text: DASH };
  return { kind: "current", text: `v${h.info.pv}` };
}

/** 主机墙一台主机的状态: 在线 / 离线 / 在线但还没有指标; 告警只看在线主机 (离线的读数是旧快照) */
export function hostFace(h: HostCard, online: boolean, v: Pick<HostVals, AlertField>): HostFace {
  const empty = ALERT_FIELDS.every((f) => v[f] === undefined);
  const state: HostState = !online ? "offline" : empty ? "empty" : "online";
  const alerts: HostAlert[] = [];
  if (state === "online")
    for (const field of ALERT_FIELDS) {
      const pct = v[field];
      if (pct !== undefined && pct >= USAGE_WARN) alerts.push({ field, pct, tone: pct >= USAGE_HOT ? "danger" : "warning" });
    }
  return { state, probe: probeOf(h), alerts };
}

/** 有没有 >= 90% 的严重告警 (行与卡片左边的红线, 汇总的告警数) */
export const isHot = (f: HostFace): boolean => f.alerts.some((a) => a.tone === "danger");

export type HostSum = { total: number; online: number; offline: number; alerts: number; stale: number; rx: number; tx: number };

/** 主机墙顶部汇总: 告警 = 有严重告警的在线主机, 待更新 = 旧版 + 早期探针, 网络 = 在线主机的速率合计 (KB/s) */
export function hostSummary(list: readonly HostCard[], isOnline: (h: HostCard) => boolean, valuesOf: (h: HostCard) => HostVals): HostSum {
  const sum: HostSum = { total: list.length, online: 0, offline: 0, alerts: 0, stale: 0, rx: 0, tx: 0 };
  for (const h of list) {
    const on = isOnline(h);
    const v = valuesOf(h);
    const f = hostFace(h, on, v);
    if (f.probe.kind === "stale" || f.probe.kind === "legacy") sum.stale++;
    if (!on) {
      sum.offline++;
      continue;
    }
    sum.online++;
    if (isHot(f)) sum.alerts++;
    sum.rx += v.rx ?? 0;
    sum.tx += v.tx ?? 0;
  }
  return sum;
}
