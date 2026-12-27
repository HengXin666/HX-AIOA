import { CF_SERIES_PER, cfSeriesQuant, type CfBucket, type CfSeries, type CfTimeline } from "@hx-aioa/protocol";
import { CF_LIMITS, CF_STORAGE_LIMIT, gql } from "./api-cf";
import { CF_BUDGET } from "./cf-budget";
import { STORAGE_LIMITS } from "./api-cf-storage";
import { cfCached } from "./cf-cache";
import { DAY_MS, frameOf, levelSeries, type Row, type SeriesMeta, sumBuckets, sumSeries, timelineOf } from "./cf-timeline";
import type { Env } from "./env";

// CF 额度按时段 (#215): 每个数据集单独查, 某个查不到 (计划不支持, 权限不够) 只把它的序列标 unavailable。
// 数据集与字段已对照 CF GraphQL 内省核过, 见 docs/deploy/cf-usage.md "按时段"。
const CACHE_MS = 5 * 60_000;
const ROWS = 5000;
// 30m 用 15 分钟维度再两两合并, 行数是 5 分钟维度的三分之一
const DIM: Record<CfBucket, string> = { "1h": "datetimeHour", "30m": "datetimeFifteenMinutes" };
const NO_STORAGE = "CF 今天没有存储统计";

type DataSet = "worker" | "doInv" | "doPer" | "doSto" | "d1Ops" | "d1Sto";
type Spec = { dataset: string; agg: "sum" | "max"; fields: string[]; group?: string };
const SPECS: Record<DataSet, Spec> = {
  worker: { dataset: "workersInvocationsAdaptive", agg: "sum", fields: ["requests"] },
  doInv: { dataset: "durableObjectsInvocationsAdaptiveGroups", agg: "sum", fields: ["requests"] },
  doPer: { dataset: "durableObjectsPeriodicGroups", agg: "sum", fields: ["duration", "rowsRead", "rowsWritten"] },
  doSto: { dataset: "durableObjectsStorageGroups", agg: "max", fields: ["storedBytes"] },
  d1Ops: { dataset: "d1AnalyticsAdaptiveGroups", agg: "sum", fields: ["rowsRead", "rowsWritten", "readQueries", "writeQueries"] },
  d1Sto: { dataset: "d1StorageAdaptiveGroups", agg: "max", fields: ["databaseSizeBytes"], group: "databaseId" },
};

type Val = Record<string, number | undefined>;
// budget: 对应 CF_BUDGET 的键, 有它的序列带每日红线 (#1736)
type Def = SeriesMeta & { set: DataSet; level?: boolean; budget?: string; value: (v: Val) => number };
const f1 = (k: string) => (v: Val) => v[k] ?? 0;

// 每日额度沿用 CF_LIMITS / STORAGE_LIMITS; 用函数取, 免得循环引用时还没初始化
function defs(): Def[] {
  const lim = (k: string) => CF_LIMITS.find((l) => l.key === k)?.limit;
  return [
    { key: "doRequests", product: "do", label: "DO 请求", unit: "次", limit: lim("doRequests"), set: "doInv", budget: "doRequests", value: f1("requests") },
    { key: "doDuration", product: "do", label: "DO 时长", unit: "GB-s", limit: lim("doDuration"), set: "doPer", budget: "doDuration", value: f1("duration") },
    { key: "doRowsRead", product: "do", label: "DO 行读取", unit: "行", limit: lim("rowsRead"), set: "doPer", budget: "rowsRead", value: f1("rowsRead") },
    { key: "doRowsWritten", product: "do", label: "DO 行写入", unit: "行", limit: lim("rowsWritten"), set: "doPer", budget: "rowsWritten", value: f1("rowsWritten") },
    { key: "doStoredBytes", product: "do", label: "DO 存储", unit: "B", limit: CF_STORAGE_LIMIT, set: "doSto", level: true, value: f1("storedBytes") },
    { key: "d1RowsRead", product: "d1", label: "D1 行读取", unit: "行", limit: STORAGE_LIMITS.d1RowsRead, set: "d1Ops", value: f1("rowsRead") },
    { key: "d1RowsWritten", product: "d1", label: "D1 行写入", unit: "行", limit: STORAGE_LIMITS.d1RowsWritten, set: "d1Ops", value: f1("rowsWritten") },
    { key: "d1Queries", product: "d1", label: "D1 查询", unit: "次", set: "d1Ops", value: (v) => (v.readQueries ?? 0) + (v.writeQueries ?? 0) },
    { key: "d1StoredBytes", product: "d1", label: "D1 存储", unit: "B", limit: STORAGE_LIMITS.d1Bytes, set: "d1Sto", level: true, value: f1("databaseSizeBytes") },
    { key: "workerRequests", product: "worker", label: "Worker 请求", unit: "次", limit: lim("workerRequests"), set: "worker", budget: "workerRequests", value: f1("requests") },
  ];
}

export function queryOf(s: Spec, bucket: CfBucket): string {
  const dims = [DIM[bucket], s.group].filter(Boolean).join(" ");
  return `query($a: String!, $s: Time!, $e: Time!) { viewer { accounts(filter: {accountTag: $a}) {
  rows: ${s.dataset}(limit: ${ROWS}, filter: {datetime_geq: $s, datetime_leq: $e}) { ${s.agg} { ${s.fields.join(" ")} } dimensions { ${dims} } }
} } }`;
}

type Raw = { dims: Record<string, string>; val: Val };
type Data = { viewer?: { accounts?: { rows?: ({ dimensions?: Record<string, string> } & Record<string, Val | undefined>)[] }[] } };

async function load(env: Env, set: DataSet, bucket: CfBucket, vars: Record<string, string>): Promise<Raw[]> {
  const s = SPECS[set];
  const d = await gql<Data>(env, queryOf(s, bucket), vars);
  return (d.viewer?.accounts?.[0]?.rows ?? []).map((r) => ({ dims: r.dimensions ?? {}, val: r[s.agg] ?? {} }));
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 由各数据集的结果 (或失败原因) 拼出时段序列; 纯函数, 单测直接喂。行里昨天的桶 (#1736) 进 prev, 增量类再带红线与归一后的结论行 (每次 DO 请求 / D1 查询 / Worker 请求)。 */
export function buildTimeline(bucket: CfBucket, now: number, got: Partial<Record<DataSet, Raw[] | string>>): CfTimeline {
  const f = frameOf(bucket, now);
  const y = { ...f, start: f.start - DAY_MS, resetAt: f.start, now: f.start - 1, elapsed: f.count };
  const series: CfSeries[] = defs().map(({ set, level, value, budget, ...m }) => {
    const raw = got[set];
    if (raw === undefined || typeof raw === "string") return { ...m, kind: level ? "level" : "sum", unavailable: raw ?? "没有查询" };
    const group = SPECS[set].group;
    const rows: Row[] = raw.map((r) => ({ t: r.dims[DIM[bucket]] ?? "", v: value(r.val), ...(group ? { id: r.dims[group] } : {}) }));
    if (level) return levelSeries(m, rows, f, NO_STORAGE);
    const ratio = budget ? CF_BUDGET[budget]?.red : undefined;
    // 昨天那次没查到 (没有落在昨天的行) 就不带 prev, 不当昨天是 0
    const had = rows.some((r) => Date.parse(r.t) < f.start);
    const s: CfSeries = { ...sumSeries(m, rows, f), ...(had ? { prev: sumBuckets(rows, y) } : {}), ...(ratio && m.limit ? { red: m.limit * ratio } : {}) };
    return s;
  });
  // 结论行要同一张表里的分母那一项 (#1736 重做, CF_SERIES_PER), 所以等各项都拼好再算
  const byKey = new Map(series.map((s) => [s.key, s]));
  const den = (key: string) => byKey.get(CF_SERIES_PER[key]?.den ?? "");
  return timelineOf(bucket, f, series.map((s) => (s.kind === "sum" && s.points ? { ...s, quant: cfSeriesQuant(s, f, den(s.key)) } : s)));
}

/** now 落在哪个 UTC 日就取那天 (前一天传那天日末前 1 毫秒, #1511), 缓存键带日子; 昨天整天另查一次 (#1736, 单次查询不跨 24 小时), 查不到只少昨天的对照。 */
export async function cfTimeline(env: Env, bucket: CfBucket, now = Date.now()): Promise<CfTimeline> {
  return cfCached(`timeline-${bucket}-${new Date(now).toISOString().slice(0, 10)}`, CACHE_MS, now, async () => {
    const f = frameOf(bucket, now);
    const iso = (t: number) => new Date(t).toISOString();
    const today = { a: env.CF_ACCOUNT_ID!, s: iso(f.start), e: iso(now) };
    const prev = { a: env.CF_ACCOUNT_ID!, s: iso(f.start - DAY_MS), e: iso(f.start - 1) };
    const sets = Object.keys(SPECS) as DataSet[];
    const res = await Promise.all(sets.map((s) => load(env, s, bucket, today).catch((e) => `查不到 ${SPECS[s].dataset}: ${errText(e)}`)));
    const old = await Promise.all(sets.map((s) => (SPECS[s].agg === "sum" ? load(env, s, bucket, prev).catch(() => []) : Promise.resolve([]))));
    return buildTimeline(bucket, now, Object.fromEntries(sets.map((s, i) => [s, typeof res[i] === "string" ? res[i] : [...old[i]!, ...res[i]!]])));
  });
}
