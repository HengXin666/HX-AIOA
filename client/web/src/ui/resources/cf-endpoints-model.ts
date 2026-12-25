import { CF_DO_GB, type CfEndpoints, type CfEpCell, type CfEpDim, type CfEpHour, type CfUsage } from "@hx-aioa/protocol";

// CF 额度页 "按接口" (#1504, 切点 ui.cf.endpoints.rank 的 core) 的纯逻辑: 维度取值, 排行, 满载估算, 未计量, 展开的柱; 自测 cf-endpoints.check.ts
// 满载口径: 每天 = 窗口内最忙的一小时 × 24, 空闲小时不拉低; 全天合计按每小时全部入口合计取最忙的一小时
export const HOURS_DAY = 24;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const MS_S = 1000;
export const TOP_ROWS = 12;
// 本部署的脚本名 (wrangler name); 账单按 worker 拆时只取它
export const SELF_SCRIPT = "hx-aioa";

export type EpKind = "http" | "ws" | "sched" | "init";
export const KIND_LABEL: Record<EpKind, string> = { http: "HTTP 接口", ws: "长连接帧", sched: "定时 / 闹钟 / RPC", init: "唤醒 init" };
export const DIM_LABEL: Record<CfEpDim, string> = { rowsWritten: "行写", rowsRead: "行读", doRequests: "DO 请求", doDuration: "DO 时长", workerRequests: "Worker 请求" };
export const DIM_UNIT: Record<CfEpDim, string> = { rowsWritten: "行", rowsRead: "行", doRequests: "次", doDuration: "GB-s", workerRequests: "次" };

const HTTP = /^[A-Z]+ \//;

/** 入口种类: 路由模板是 HTTP, ws 开头是长连接帧, init 是唤醒, 其余 (cron, alarm, rpc, 其他) 归定时 / 闹钟 / RPC。 */
export function kindOf(entry: string): EpKind {
  if (HTTP.test(entry)) return "http";
  if (entry.startsWith("ws ")) return "ws";
  if (entry === "init" || entry.startsWith("init ")) return "init";
  return "sched";
}

/** 一格在某个维度上的值: DO 时长 = 活跃秒 × 0.125 GB; Worker 请求只数 HTTP 入口。 */
export function valueOf(c: CfEpCell | undefined, dim: CfEpDim, entry: string): number {
  if (!c) return 0;
  if (dim === "rowsWritten") return c.w;
  if (dim === "rowsRead") return c.r;
  if (dim === "doRequests") return c.n;
  if (dim === "doDuration") return (c.ms / MS_S) * CF_DO_GB;
  return kindOf(entry) === "http" ? c.n : 0;
}

/** 一小时全部入口在该维度的合计。 */
export const hourTotal = (h: CfEpHour, dim: CfEpDim) => Object.entries(h.e).reduce((n, [e, c]) => n + valueOf(c, dim, e), 0);

/** 入口的满载每天: 窗口内它最忙的一小时 × 24。 */
export const fullOf = (hours: CfEpHour[], dim: CfEpDim, entry: string) => Math.max(0, ...hours.map((h) => valueOf(h.e[entry], dim, entry))) * HOURS_DAY;

/** 全天合计的满载: 每小时全部入口合计, 取最忙的一小时 × 24。 */
export const fullTotal = (hours: CfEpHour[], dim: CfEpDim) => Math.max(0, ...hours.map((h) => hourTotal(h, dim))) * HOURS_DAY;

export type EpRow = { entry: string; kind: EpKind; today: number; full: number; red?: number; share: number };
export type EpRank = { dim: CfEpDim; rows: EpRow[]; rest: EpRow[]; metered: number; billed?: number; unmetered?: number; total: number; full: number; red?: number };

/** CF 账单今天该项: 有按 worker 拆时取本部署脚本, 否则总量; 没配置或没有这一项时没有。 */
export function billedOf(usage: CfUsage | null | undefined, dim: CfEpDim): number | undefined {
  const it = usage?.items?.find((i) => i.key === dim);
  if (!it) return undefined;
  const script = usage?.doScripts?.script ?? SELF_SCRIPT;
  return it.by?.find((p) => p.name === script)?.used ?? it.used;
}

/** 排行: 今天范围按今天的量排, 近 7 天按满载排; 前 TOP_ROWS 行之后进 rest; 未计量 = 账单 − 计量合计 (不小于 0), 今天的总量取两者大的。 */
export function rank(ep: CfEndpoints, dim: CfEpDim, usage?: CfUsage | null, top = TOP_ROWS): EpRank {
  const entries = new Set([...Object.keys(ep.today), ...ep.hours.flatMap((h) => Object.keys(h.e))]);
  const red = ep.red[dim];
  const metered = [...entries].reduce((n, e) => n + valueOf(ep.today[e], dim, e), 0);
  const billed = billedOf(usage, dim);
  const unmetered = billed === undefined ? undefined : Math.max(0, billed - metered);
  const total = Math.max(metered, billed ?? 0);
  const all = [...entries]
    .map((entry) => {
      const today = valueOf(ep.today[entry], dim, entry);
      return { entry, kind: kindOf(entry), today, full: fullOf(ep.hours, dim, entry), ...(red ? { red } : {}), share: total ? today / total : 0 };
    })
    .filter((r) => r.today > 0 || r.full > 0)
    .sort((a, b) => (ep.days === 1 ? b.today - a.today || b.full - a.full : b.full - a.full || b.today - a.today) || (a.entry < b.entry ? -1 : 1));
  return { dim, rows: all.slice(0, top), rest: all.slice(top), metered, ...(billed !== undefined ? { billed, unmetered } : {}), total, full: fullTotal(ep.hours, dim), ...(red ? { red } : {}) };
}

/** 展开一行的柱: 今天按小时 (0 到 23 点, UTC 起点), 近 7 天按天; line 是满载虚线 (每小时 = 最忙一小时, 每天 = 最忙一小时 × 24)。 */
export function barsOf(ep: CfEndpoints, dim: CfEpDim, entry: string): { at: number[]; values: number[]; line: number; step: "hour" | "day" } {
  const start = Math.floor(ep.at / DAY_MS) * DAY_MS - (ep.days - 1) * DAY_MS;
  const peak = fullOf(ep.hours, dim, entry) / HOURS_DAY;
  const day = ep.days > 1;
  const n = day ? ep.days : HOURS_DAY;
  const step = day ? DAY_MS : HOUR_MS;
  const values = new Array<number>(n).fill(0);
  for (const h of ep.hours) {
    const i = Math.floor((h.at - start) / step);
    if (i >= 0 && i < n) values[i]! += valueOf(h.e[entry], dim, entry);
  }
  return { at: values.map((_, i) => start + i * step), values, line: day ? peak * HOURS_DAY : peak, step: day ? "day" : "hour" };
}

/** 数值文字: 时长留两位小数, 其余取整加千分位。 */
export function amount(v: number, dim: CfEpDim, locale = "zh-CN"): string {
  const digits = dim === "doDuration" ? 2 : 0;
  return `${v.toLocaleString(locale, { maximumFractionDigits: digits, minimumFractionDigits: digits && v > 0 && v < 1 ? digits : 0 })} ${DIM_UNIT[dim]}`;
}

// 中文后面接英文开头的维度名 (DO, Worker) 时空一格
export const after = (zh: string, label: string) => (/^[A-Za-z]/.test(label) ? `${zh} ${label}` : `${zh}${label}`);

export const pctText = (f: number) => `${(f * 100).toFixed(f > 0 && f < 0.01 ? 2 : 1)}%`;

/** 顶部一句: 最费的入口占今天该项多少, 满载估算全天占红线多少。 */
export function summaryOf(r: EpRank, locale?: string): string {
  const top = [...r.rows].sort((a, b) => b.today - a.today)[0];
  const head = top && top.today > 0 ? `${after("今天", DIM_LABEL[r.dim])}最多的是 ${top.entry}, 占 ${pctText(top.share)}` : `${after("今天还没有", DIM_LABEL[r.dim])}计量`;
  const est = r.red ? `满载估算全天 ${amount(r.full, r.dim, locale)}, 是红线的 ${pctText(r.full / r.red)}` : `满载估算全天 ${amount(r.full, r.dim, locale)}`;
  return `${head}; ${est}`;
}

/** 占红线的语气: 满载超红线红, 过一半黄。 */
export function redTone(full: number, red?: number): "danger" | "warning" | "muted" {
  if (!red) return "muted";
  const f = full / red;
  return f >= 1 ? "danger" : f >= 0.5 ? "warning" : "muted";
}
