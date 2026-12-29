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

// 主机墙 (#167; #34257 按 dstatus 首页图重写: 卡片 / 列表两种排法共用一套状态语言) 与主机详情的界面切点; 插件与内部源码按这些 id 包皮
export const HOST_POINT = {
  summary: "ui.res.hosts.summary",
  filter: "ui.res.hosts.filter",
  row: "ui.res.hosts.row",
  card: "ui.res.hosts.card",
  look: "ui.res.hosts.look",
  alert: "ui.res.hosts.alert",
  status: "ui.res.hosts.status",
  offline: "ui.res.hosts.offline",
  upgrade: "ui.res.hosts.upgrade",
  trends: "ui.res.hosts.trends",
  unreported: "ui.res.hosts.unreported",
} as const;

/** 一台主机的读数 (实时推送优先, 没到时是最后快照); 字段同协议 FIELD_* */
export type HostVals = { cpu?: number; mem?: number; disk?: number; load?: number; rx?: number; tx?: number; temp?: number };
export type HostState = "online" | "offline" | "empty";
export type ProbeKind = "current" | "stale" | "legacy" | "unknown";
export type AlertField = "cpu" | "mem" | "disk" | "temp";
export type HostAlert = { field: AlertField; value: number; tone: "warning" | "danger" };
export type HostFace = { state: HostState; probe: { kind: ProbeKind; text: string }; alerts: HostAlert[] };
const USAGE_FIELDS = ["cpu", "mem", "disk"] as const;
// 温度到 85°C 算告警 (只有一档, 红); 75°C 起读数标黄
export const TEMP_HOT = 85;
export const TEMP_WARN = 75;
export const ALERT_LABEL: Record<AlertField, string> = { cpu: "CPU", mem: "内存", disk: "磁盘", temp: "温度" };
export const PROBE_TONE: Record<ProbeKind, KitTone> = { current: "success", stale: "warning", legacy: "danger", unknown: "muted" };
export const tempTone = (c?: number): KitTone => (c === undefined ? "muted" : c >= TEMP_HOT ? "danger" : c >= TEMP_WARN ? "warning" : "success");

/** 探针版本: 最新写 "v18", 旧版写 "v13 可更新", 还不报版本的早期探针写 "旧版探针", 还没报过主机信息写 "-" */
export function probeOf(h: HostCard): HostFace["probe"] {
  if (isStale(h)) return { kind: "stale", text: `v${h.info.pv} 可更新` };
  if (isLegacy(h)) return { kind: "legacy", text: "旧版探针" };
  if (h.info.pv === undefined) return { kind: "unknown", text: DASH };
  return { kind: "current", text: `v${h.info.pv}` };
}

/** 只按最新读数算的当前告警: CPU / 内存 / 磁盘 >= 80 黄, >= 90 红; 温度 >= 85 红。红的在前, 同档按读数从高到低 */
export function alertsOf(v: Pick<HostVals, AlertField>): HostAlert[] {
  const out: HostAlert[] = [];
  for (const field of USAGE_FIELDS) {
    const pct = v[field];
    if (pct !== undefined && pct >= USAGE_WARN) out.push({ field, value: pct, tone: pct >= USAGE_HOT ? "danger" : "warning" });
  }
  if (v.temp !== undefined && v.temp >= TEMP_HOT) out.push({ field: "temp", value: v.temp, tone: "danger" });
  return out.sort((a, b) => Number(b.tone === "danger") - Number(a.tone === "danger") || b.value - a.value);
}

/** 告警一项的文字: "磁盘 96.8%" / "温度 88.0°C" */
export const alertText = (a: HostAlert): string => `${ALERT_LABEL[a.field]} ${a.value.toFixed(1)}${a.field === "temp" ? "°C" : "%"}`;

/** 主机墙一台主机的状态: 在线 / 离线 / 在线但还没有指标; 告警只看在线主机 (离线的读数是旧快照, 计进离线不计告警) */
export function hostFace(h: HostCard, online: boolean, v: Pick<HostVals, AlertField>): HostFace {
  const empty = USAGE_FIELDS.every((f) => v[f] === undefined);
  const state: HostState = !online ? "offline" : empty ? "empty" : "online";
  return { state, probe: probeOf(h), alerts: state === "online" ? alertsOf(v) : [] };
}

/** 有没有红色告警 (行与卡片左边的红线) */
export const isHot = (f: HostFace): boolean => f.alerts.some((a) => a.tone === "danger");
/** 旧版探针 = 可更新 + 不认远程更新的早期探针 */
export const isOld = (f: HostFace): boolean => f.probe.kind === "stale" || f.probe.kind === "legacy";

/** 离线多久: "刚刚" / "12 分钟" / "3 小时" / "2 天" */
export function sinceOf(at: number, now = Date.now()): string {
  const min = Math.max(0, Math.floor((now - at) / 60_000));
  if (min < 1) return "刚刚";
  if (min < 60) return `${min} 分钟`;
  if (min < 1440) return `${Math.floor(min / 60)} 小时`;
  return `${Math.floor(min / 1440)} 天`;
}

export type HostSum = { total: number; online: number; offline: number; alerts: number; hot: number; old: number; rx: number; tx: number };

/** 主机墙顶部汇总: 告警 = 有告警的在线主机 (hot 是其中有红色的), 旧版 = 可更新 + 早期探针, 网络 = 在线主机的速率合计 (KB/s) */
export function hostSummary(list: readonly HostCard[], isOnline: (h: HostCard) => boolean, valuesOf: (h: HostCard) => HostVals): HostSum {
  const sum: HostSum = { total: list.length, online: 0, offline: 0, alerts: 0, hot: 0, old: 0, rx: 0, tx: 0 };
  for (const h of list) {
    const on = isOnline(h);
    const v = valuesOf(h);
    const f = hostFace(h, on, v);
    if (isOld(f)) sum.old++;
    if (!on) {
      sum.offline++;
      continue;
    }
    sum.online++;
    if (f.alerts.length) sum.alerts++;
    if (isHot(f)) sum.hot++;
    sum.rx += v.rx ?? 0;
    sum.tx += v.tx ?? 0;
  }
  return sum;
}

// 主机墙的筛选 / 排序 / 搜索 (三种排法共用, 记在查询串 ?hf=&hs=&hq=)
export const HOST_FILTERS = ["alert", "offline", "old"] as const;
export type HostFilter = (typeof HOST_FILTERS)[number];
export const FILTER_LABEL: Record<HostFilter, string> = { alert: "告警", offline: "离线", old: "旧版" };
// 排序 (#34257 按 dstatus 首页图): 图里的排序项只留我们有数据的; 开机以来流量 / 到期 / 延迟 / 丢包率 / 剩余流量 / 今日流量 探针没报, 不做
export const HOST_SORTS = ["default", "name", "uptime", "cpu", "mem", "disk", "rx", "tx"] as const;
export type HostSort = (typeof HOST_SORTS)[number];
export const SORT_LABEL: Record<HostSort, string> = { default: "默认排序", name: "名称", uptime: "在线时间", cpu: "CPU使用率", mem: "内存使用率", disk: "硬盘使用率", rx: "下载速度", tx: "上传速度" };
export type SortDir = "desc" | "asc";
export type WallQuery = { filter: HostFilter | null; sort: HostSort; dir: SortDir; q: string };

export function matchFilter(f: HostFace, filter: HostFilter | null): boolean {
  if (filter === "alert") return f.alerts.length > 0;
  if (filter === "offline") return f.state === "offline";
  if (filter === "old") return isOld(f);
  return true;
}

/** 搜索: 按空格分词, 每个词都要出现在 探针名 / 主机名 / IP / 系统 里 (不分大小写) */
export function matchQuery(h: HostCard, q: string): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = [h.subject, h.info.hostname, h.info.ip, h.info.os, h.info.arch].filter(Boolean).join(" ").toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** 排序: 在线的总在前 (离线的读数是旧快照), 同组按所选项 (默认从高到低, asc 反过来), 没读数的排最后; 名字默认 A → Z; 默认保持传入顺序 */
export function sortHosts<T extends { h: HostCard; on: boolean; v: HostVals }>(rows: readonly T[], sort: HostSort, dir: SortDir = "desc"): T[] {
  if (sort === "default") return [...rows];
  const sign = dir === "asc" ? -1 : 1;
  if (sort === "name") return [...rows].sort((a, b) => sign * a.h.subject.localeCompare(b.h.subject));
  const key = (r: T): number | undefined => (sort === "uptime" ? (r.h.info.bootAt === undefined ? undefined : -r.h.info.bootAt) : r.v[sort]);
  return [...rows].sort((a, b) => {
    if (a.on !== b.on) return Number(b.on) - Number(a.on);
    const x = key(a);
    const y = key(b);
    if (x === undefined || y === undefined) return x === y ? 0 : x === undefined ? 1 : -1;
    return sign * (y - x);
  });
}

/** 墙上要画的主机: 先搜索再筛选再排序 */
export function wallView(list: readonly HostCard[], isOnline: (h: HostCard) => boolean, valuesOf: (h: HostCard) => HostVals, w: WallQuery): HostCard[] {
  const rows = list
    .filter((h) => matchQuery(h, w.q))
    .map((h) => {
      const on = isOnline(h);
      const v = valuesOf(h);
      return { h, on, v, face: hostFace(h, on, v) };
    })
    .filter((r) => matchFilter(r.face, w.filter));
  return sortHosts(rows, w.sort, w.dir).map((r) => r.h);
}

// 主机详情的走势: 探针在 watch 时把最近 1440 个一分钟点一次推来 (history), 之后每几秒追加实时点; 这里只切这一份缓冲, 不另取数据
const MIN = 60_000;
export const TREND_RANGES = { "1h": 60 * MIN, "6h": 360 * MIN, "24h": 1440 * MIN } as const;
export type TrendRange = keyof typeof TREND_RANGES;
export const RANGE_LABEL: Record<TrendRange, string> = { "1h": "1 小时", "6h": "6 小时", "24h": "24 小时" };
// 一张图最多这么多格; 每格至少一分钟 (探针历史就是一分钟一点, 更细只会切出空格)
export const TREND_SLOTS = 240;
export type TrendPoint = { t: number; v: number | null };

/** 把缓冲切到最近 rangeMs (以最后一点为终点), 按等长时间格聚合, 每格取峰值 (尖峰不被平均掉); 没有点的格给 null (图上断开, 不补数) */
export function sliceRange(ts: readonly number[], values: readonly number[], rangeMs: number, slots = TREND_SLOTS): TrendPoint[] {
  const end = ts.at(-1);
  if (end === undefined) return [];
  const slot = Math.max(MIN, rangeMs / slots);
  const n = Math.ceil(rangeMs / slot);
  const start = end - n * slot;
  const peak: (number | null)[] = new Array(n).fill(null);
  let first = n;
  for (let i = 0; i < ts.length; i++) {
    const t = ts[i]!;
    const v = values[i];
    if (t <= start || v === undefined || !Number.isFinite(v)) continue;
    const k = Math.min(n - 1, Math.floor((t - start - 1) / slot));
    peak[k] = peak[k] === null ? v : Math.max(peak[k]!, v);
    first = Math.min(first, k);
  }
  // 缓冲早于第一点的部分不画 (那段探针没给数据, 不是 0)
  return peak.slice(first).map((v, i) => ({ t: start + (first + i + 1) * slot, v }));
}

/** 缓冲里这个字段有数据的时长 (毫秒), 用来写 "探针只给了最近 2 小时" */
export function spanOf(ts: readonly number[], values: readonly number[]): number {
  let lo: number | undefined;
  let hi: number | undefined;
  for (let i = 0; i < ts.length; i++)
    if (Number.isFinite(values[i])) {
      lo ??= ts[i];
      hi = ts[i];
    }
  return lo === undefined || hi === undefined ? 0 : hi - lo;
}

/** IP 是 v4 还是 v6 (卡头的 IPv4 / IPv6 标); 没报 IP 不画 */
export const ipFamily = (ip?: string): "IPv4" | "IPv6" | null => (!ip ? null : ip.includes(":") ? "IPv6" : "IPv4");

/** 网速 KB/s -> Mbps (dstatus 卡片的写法): 不到 1 Mbps 写 Kbps; 没值给 "-" */
export function mbpsOf(kbps?: number): { num: string; unit: string } {
  if (kbps === undefined) return { num: DASH, unit: "" };
  const bits = (kbps * KIB * 8) / 1000;
  return bits >= 1000 ? { num: (bits / 1000).toFixed(2), unit: "Mbps" } : { num: bits.toFixed(bits >= 100 ? 0 : 1), unit: "Kbps" };
}

/** 负载占核数的百分比 (负载格的细条); 没核数或没负载时没有 */
export const loadPct = (load?: number, cores?: number): number | undefined => (load === undefined || !cores ? undefined : Math.min(PCT, (load * PCT) / cores));

/** 已运行整天数 (卡脚 "在线 N天"); 没开机时间时没有 */
export const upDays = (bootAt?: number, now = Date.now()): number | undefined => (bootAt === undefined ? undefined : Math.max(0, Math.floor((now - bootAt) / 86_400_000)));

// 探针协议里没有的读数: 页面写一行 "探针没报", 不拿别的数凑
export const UNREPORTED = ["累计流量", "swap", "多磁盘", "load5 / load15"] as const;
/** 探针没报的读数: 协议里本来就没有的 + 这台没报过的温度 */
export const unreportedOf = (hasTemp: boolean): string[] => [...UNREPORTED, ...(hasTemp ? [] : ["温度"])];
