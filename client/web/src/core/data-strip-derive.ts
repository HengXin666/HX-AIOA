import {
  CATEGORY_OF,
  METRIC_FIELDS,
  type CfUsage,
  type GithubDailyResult,
  type HostCard,
  type MetricLatest,
  type PluginView,
  type SpaceData,
  type SpaceWithState,
  type ViewCell,
  type ViewKpi,
  type ViewNode,
  type ViewRow,
} from "@hx-aioa/protocol";
import type { DataItem } from "./bell-model";
import { fmtNum, MAX_FIGS, MAX_KPI, NOT_REPORTED, staleWarn, type Fetched, type RowDraft, type StripFig, type StripWarn } from "./data-strip-model";

// 每种来源怎么取 "最重点的几个数": 来源声明了 kpi 就用它, 没声明按这里的启发式从它已经在画的数据里挑
const PCT = 100;
const DISK_WARN = 90;
const QUOTA_WARN = 0.8;
const QUOTA_DANGER = 0.95;
// 主机的指标默认约每分钟一次; 离线由 hosts 帧的 online 说, 这里只推断 "在线却很久没新指标"
const HOST_EXPECT_MS = 60_000;
const METRIC_EXPECT_MS = 5 * 60_000;
const SPARK_DAYS = 14;
const HOST_FIELDS = ["cpu", "mem", "disk"] as const;
const WARN_KEY = "warn";
const CRIT_KEY = "crit";
const GITHUB = /github/i;
const CLOUDFLARE = /^(cf|cloudflare)\b/i;

const unitOf = (field: string, units?: Record<string, string>) => units?.[field] ?? METRIC_FIELDS[field]?.unit ?? "";
const fieldName = (field: string) => METRIC_FIELDS[field]?.name ?? field;
const metricFigs = (values: Record<string, number>, units?: Record<string, string>, order: readonly string[] = HOST_FIELDS): StripFig[] => {
  const keys = [...order.filter((k) => k in values), ...Object.keys(values).filter((k) => !order.includes(k))];
  return keys.slice(0, MAX_FIGS).map((k) => ({ label: fieldName(k), value: `${fmtNum(values[k]!)}${unitOf(k, units)}` }));
};

export function hostDraft(h: HostCard, now: number): RowDraft {
  const values = h.last?.values ?? {};
  const warns: StripWarn[] = [];
  if (!h.online) warns.push({ text: "离线", level: "danger", derived: false });
  else {
    const s = staleWarn(h.last?.ts, HOST_EXPECT_MS, now, 5);
    if (s) warns.push(s);
  }
  const disk = values.disk;
  if (disk !== undefined && disk >= DISK_WARN) warns.push({ text: `磁盘 ${fmtNum(disk)}%`, level: "warning", derived: true });
  const figs = metricFigs(values);
  return {
    id: `host:${h.subject}`,
    kind: "host",
    title: h.info.hostname || h.subject,
    figs: h.avail !== undefined && figs.length < MAX_FIGS ? [...figs, { label: "可用", value: `${h.avail.toFixed(1)}%` }] : figs,
    at: h.last?.ts ?? h.seen,
    reported: figs.length > 0,
    seen: h.seen,
    warns,
    owns: (d) => d.subject === h.subject,
  };
}

/** metrics/latest 里不是主机的主体 (Beszel, Netdata 等推来的), 各成一行。 */
export function metricDraft(subject: string, m: MetricLatest, now: number): RowDraft {
  const warn = staleWarn(m.ts, METRIC_EXPECT_MS, now);
  return {
    id: `metric:${subject}`,
    kind: "metric",
    title: subject,
    figs: metricFigs(m.values, m.units),
    at: m.ts,
    reported: Object.keys(m.values).length > 0,
    warns: warn ? [warn] : [],
    owns: (d) => d.subject === subject,
  };
}

/** CF 用量: 最紧的几项额度, 用到八成推断为警告, 九成五为严重。403 (不是主人) 不出行。 */
export function cfDraft(r: Fetched<CfUsage>): RowDraft | null {
  if (r.status === 403) return null;
  const base = { id: "cf", kind: "cf" as const, title: "Cloudflare 用量", owns: (d: DataItem) => CLOUDFLARE.test(d.src ?? "") };
  if (r.busy) return { ...base, figs: [], reported: false, loading: true, warns: [] };
  if (r.error) return { ...base, figs: [], reported: false, note: r.error, warns: [{ text: "取不到用量", level: "warning", derived: false }] };
  const u = r.data;
  if (!u?.configured) return { ...base, figs: [], reported: false, note: "服务端没有配置 CF 读取令牌", warns: [] };
  const items = [...(u.items ?? [])].filter((i) => i.limit > 0).sort((a, b) => b.used / b.limit - a.used / a.limit);
  const warns: StripWarn[] = items.flatMap((i): StripWarn[] => {
    const f = i.used / i.limit;
    return f >= QUOTA_WARN ? [{ text: `${i.label} 已用 ${Math.round(f * PCT)}%`, level: f >= QUOTA_DANGER ? "danger" : "warning", derived: true }] : [];
  });
  const figs: StripFig[] = items.slice(0, MAX_FIGS).map((i) => {
    const f = i.used / i.limit;
    return { label: i.label, value: `${Math.round(f * PCT)}%`, tone: f >= QUOTA_DANGER ? "danger" : f >= QUOTA_WARN ? "warning" : undefined };
  });
  return { ...base, figs, at: u.at, reported: figs.length > 0, warns };
}

/** GitHub: 今天提交, 开着的 PR, 连续天数, 走势是每天提交数。403 / 404 是没启用插件, 不出行。 */
export function githubDraft(r: Fetched<GithubDailyResult>): RowDraft | null {
  if (r.status === 403 || r.status === 404) return null;
  const base = { id: "github", kind: "github" as const, title: "GitHub", owns: (d: DataItem) => GITHUB.test(d.src ?? "") || GITHUB.test(d.group) };
  if (r.busy) return { ...base, figs: [], reported: false, loading: true, warns: [] };
  if (r.error || !r.data) return { ...base, figs: [], reported: false, note: r.error, warns: [{ text: "取不到 GitHub 数据", level: "warning", derived: false }] };
  const d = r.data;
  const days = d.days.slice(-SPARK_DAYS);
  const today = days.at(-1);
  return {
    ...base,
    title: d.login ? `GitHub · ${d.login}` : "GitHub",
    figs: [
      { label: "今天提交", value: String(today?.commits ?? 0) },
      { label: "开着的 PR", value: String(d.openPrs) },
      { label: "连续", value: `${d.streak} 天` },
    ],
    spark: days.map((x) => x.commits),
    at: d.syncedAt,
    reported: true,
    warns: [],
  };
}

const num = (p: Record<string, unknown> | undefined, k: string) => (typeof p?.[k] === "number" ? (p[k] as number) : undefined);
const str = (p: Record<string, unknown> | undefined, k: string) => (typeof p?.[k] === "string" ? (p[k] as string) : undefined);

/** 插件空间: kpi 声明的组件, 否则按面板顺序的指标组件; 过了组件自己写的 warn / crit 线推断告警, 超过面板刷新间隔两倍没新值推断为停了。 */
export function spaceDraft(s: SpaceWithState, r: Fetched<SpaceData>, now: number, series: Record<string, number[]> = {}): RowDraft {
  const items = s.panels.flatMap((p) => p.items.map((it) => ({ it, every: p.refresh.mode === "interval" ? p.refresh.everySec * 1000 : undefined })));
  const metricItems = items.filter((x) => CATEGORY_OF[x.it.type] === "metric" && x.it.bind?.length);
  const picked = s.kpi?.length ? s.kpi.flatMap((id) => metricItems.filter((x) => x.it.id === id)) : metricItems;
  const base = { id: `space:${s.id}`, kind: "space" as const, title: s.title, icon: s.state?.icon ?? s.icon, declared: !!s.kpi?.length, seen: s.updated, owns: (d: DataItem) => !!s.origin && d.src === s.origin };
  if (r.busy) return { ...base, figs: [], reported: false, loading: true, warns: [] };
  if (r.error) return { ...base, figs: [], reported: false, note: r.error, warns: [{ text: "取不到数据", level: "warning", derived: false }] };
  const values = r.data?.values ?? [];
  const figs: StripFig[] = [];
  const warns: StripWarn[] = [];
  let spark: number[] | undefined;
  let at = 0;
  for (const { it, every } of picked) {
    for (const b of it.bind ?? []) {
      const v = values.find((x) => x.subject === b.subject && x.field === b.field);
      if (!v) continue;
      at = Math.max(at, v.ts);
      const label = str(it.props, "label") ?? it.title ?? `${b.subject} ${fieldName(b.field)}`;
      const crit = num(it.props, CRIT_KEY);
      const warn = num(it.props, WARN_KEY);
      const level = crit !== undefined && v.value >= crit ? "danger" : warn !== undefined && v.value >= warn ? "warning" : undefined;
      if (level) warns.push({ text: `${label} ${fmtNum(v.value)}${v.unit ?? ""}`, level, derived: true });
      if (figs.length < MAX_FIGS) figs.push({ label, value: `${fmtNum(v.value)}${str(it.props, "unit") ?? v.unit ?? ""}`, tone: level });
      const pts = series[`${b.subject}|${b.field}`];
      if (!spark && pts && pts.length > 1) spark = pts;
      const stale = staleWarn(v.ts, every, now);
      if (stale && !warns.some((w) => w.text === stale.text)) warns.push(stale);
    }
  }
  const events = r.data?.events.length ?? 0;
  if (!figs.length && events) figs.push({ label: "最近动态", value: String(events) });
  return { ...base, figs, spark, at: at || r.data?.events[0]?.ts, reported: figs.length > 0, warns };
}

const cellFig = (c: ViewCell | ViewKpi): StripFig => ({ label: c.label, value: c.value, time: c.time?.at, tone: c.tone === "warning" || c.tone === "danger" ? c.tone : undefined, ...("delta" in c && c.delta ? { delta: c.delta } : {}) });

function walk(nodes: ViewNode[], fn: (n: ViewNode) => void): void {
  for (const n of nodes) {
    fn(n);
    if (n.t === "section") walk(n.nodes, fn);
    else if (n.t === "tabs") n.items.forEach((t) => walk(t.nodes, fn));
  }
}

/** 插件界面的重点数字: view.kpi > 第一组 stats > 前几行带值的列表行; 提示条 (warning / danger) 是来源自己说的告警。 */
export function viewFigs(v: PluginView): { figs: StripFig[]; spark?: number[]; at?: number; warns: StripWarn[]; declared: boolean } {
  const warns: StripWarn[] = [];
  let stats: ViewCell[] | undefined;
  const rows: ViewRow[] = [];
  let at = 0;
  walk(v.nodes, (n) => {
    if (n.t === "banner" && (n.tone === "warning" || n.tone === "danger")) warns.push({ text: n.title ? `${n.title}: ${n.text}` : n.text, level: n.tone, derived: false });
    if (n.t === "stats" && !stats) stats = n.items;
    if (n.t === "list") rows.push(...n.rows.filter((r) => r.value !== undefined));
    if (n.t === "stats" || n.t === "kv") for (const c of n.items) at = Math.max(at, c.time?.at ?? 0);
    if (n.t === "list") for (const r of n.rows) at = Math.max(at, r.time?.at ?? 0);
  });
  if (v.kpi?.length) {
    const spark = v.kpi.find((k) => k.spark && k.spark.length > 1)?.spark;
    return { figs: v.kpi.slice(0, MAX_KPI).map(cellFig), spark, at: at || undefined, warns, declared: true };
  }
  const fromStats = (stats ?? []).filter((c) => c.value !== undefined).slice(0, MAX_FIGS).map(cellFig);
  const fromRows = rows.slice(0, MAX_FIGS - fromStats.length).map((r): StripFig => ({ label: r.title, value: r.value, delta: r.delta, tone: r.tone === "warning" || r.tone === "danger" ? r.tone : undefined }));
  const spark = rows.find((r) => r.spark && r.spark.length > 1)?.spark;
  return { figs: [...fromStats, ...fromRows], spark, at: at || undefined, warns, declared: false };
}

export type PageMount = { id: string; plugin: string; view: string; title: string; icon?: string };

export function pageDraft(m: PageMount, r: Fetched<PluginView>): RowDraft {
  const base = { id: `page:${m.plugin}:${m.id}`, kind: "page" as const, title: m.title, icon: m.icon, owns: (d: DataItem) => d.src === m.plugin };
  if (r.busy) return { ...base, figs: [], reported: false, loading: true, warns: [] };
  if (r.error || !r.data) return { ...base, figs: [], reported: false, note: r.error, warns: r.error ? [{ text: "界面取不到", level: "warning", derived: false }] : [] };
  const f = viewFigs(r.data);
  return { ...base, ...f, reported: f.figs.length > 0, note: f.figs.length ? undefined : NOT_REPORTED };
}
