import type { ViewBadge, ViewTone } from "@hx-aioa/protocol";
import type { DataItem } from "./bell-model";

// 铃铛数据道 (#426): 每个数据来源一行的小看板; 有没有告警都列出来, 有告警的置顶
export type StripKind = "host" | "metric" | "cf" | "github" | "space" | "page" | "source";
export type StripLevel = "danger" | "warning" | "ok" | "idle";
export type StripFig = { label: string; value?: string; time?: number; tone?: ViewTone; delta?: ViewBadge };
// derived: 客户端按数据推断的 (没更新, 离线, 过线), 界面标 "推断"; 其余是来源自己说的 (提示条, 取不到)
export type StripWarn = { text: string; level: "danger" | "warning"; derived: boolean };
export type StripRow = {
  id: string;
  kind: StripKind;
  title: string;
  icon?: string;
  href?: string;
  figs: StripFig[];
  spark?: number[];
  at?: number;
  reported: boolean;
  loading?: boolean;
  note?: string;
  seen?: number;
  declared?: boolean;
  warns: StripWarn[];
  alerts: DataItem[];
  events: DataItem[];
  level: StripLevel;
};
// 来源接口的结果: 还在取, 取到, 取不到 (status 是 HTTP 状态)
export type Fetched<T> = { data?: T; error?: string; status?: number; busy?: boolean };

export const MAX_FIGS = 3;
export const MAX_KPI = 4;
export const NOT_REPORTED = "未上报";
const LEVEL_RANK: Record<StripLevel, number> = { danger: 0, warning: 1, ok: 2, idle: 3 };
const ALERT_SEVERITIES = new Set(["critical", "warning"]);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export const isAlert = (d: DataItem): boolean => ALERT_SEVERITIES.has(d.severity);

export function fmtNum(v: number): string {
  if (!Number.isFinite(v)) return String(v);
  return Math.abs(v) >= 100 ? Math.round(v).toString() : v.toFixed(1).replace(/\.0$/, "");
}

export function span(ms: number): string {
  if (ms < HOUR) return `${Math.max(1, Math.round(ms / MINUTE))} 分钟`;
  if (ms < 48 * HOUR) return `${Math.round(ms / HOUR)} 小时`;
  return `${Math.round(ms / (24 * HOUR))} 天`;
}

/** 超过约定间隔的 factor 倍还没新数据, 推断为停了 (工作台约定 2 倍算过期, docs/api/spaces.md)。 */
export function staleWarn(at: number | undefined, expectMs: number | undefined, now: number, factor = 2): StripWarn | null {
  if (!at || !expectMs || now - at <= expectMs * factor) return null;
  return { text: `${span(now - at)}没更新`, level: "warning", derived: true };
}

export function levelOf(r: Pick<StripRow, "warns" | "alerts" | "reported" | "loading">): StripLevel {
  if (r.alerts.some((a) => a.severity === "critical") || r.warns.some((w) => w.level === "danger")) return "danger";
  if (r.alerts.some((a) => a.severity === "warning") || r.warns.some((w) => w.level === "warning")) return "warning";
  return r.reported && !r.loading ? "ok" : "idle";
}

export type RowDraft = Omit<StripRow, "alerts" | "events" | "level"> & { owns?: (d: DataItem) => boolean };

function sourceRow(group: string, items: DataItem[]): RowDraft {
  const latest = items.reduce((a, b) => (b.ts > a.ts ? b : a));
  const crit = items.filter((d) => d.severity === "critical").length;
  return {
    id: `source:${latest.src ?? group}`,
    kind: "source",
    title: group,
    figs: [{ label: "未处理", value: String(items.length) }, ...(crit ? [{ label: "严重", value: String(crit), tone: "danger" as const }] : [])],
    at: latest.ts,
    note: latest.title,
    reported: true,
    warns: [],
  };
}

/** 把推送事件挂到它所属的来源行上, 认不出归属的按来源各成一行; 再算状态与排序。 */
export function assemble(drafts: RowDraft[], events: DataItem[]): StripRow[] {
  const rows: StripRow[] = drafts.map(({ owns: _o, ...d }) => ({ ...d, alerts: [], events: [], level: "idle" }));
  const loose = new Map<string, DataItem[]>();
  for (const e of events) {
    const i = drafts.findIndex((d) => d.owns?.(e));
    if (i >= 0) rows[i]!.events.push(e);
    else loose.set(e.group, [...(loose.get(e.group) ?? []), e]);
  }
  for (const [group, items] of loose) rows.push({ ...sourceRow(group, items), alerts: [], events: items, level: "idle" });
  for (const r of rows) {
    r.events.sort((a, b) => b.ts - a.ts);
    r.alerts = r.events.filter(isAlert);
    r.level = levelOf(r);
  }
  return rows.map((r, i) => ({ r, i })).sort((a, b) => LEVEL_RANK[a.r.level] - LEVEL_RANK[b.r.level] || a.i - b.i).map((x) => x.r);
}

/** 数据道标签上的数: 有告警 (推送的或推断的) 的来源行数。 */
export const stripBadge = (rows: StripRow[]): number => rows.filter((r) => r.level === "danger" || r.level === "warning").length;
