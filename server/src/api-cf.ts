import { CAP_CF_QUOTA, CF_BUCKET_QUERY, CF_DO_HUB_CLASS, CF_DO_WATCHER_CLASS, CF_WARDEN_PREFIX, type CfDoScripts, type CfUsage, isCfBucket, PATH_CF_SQL, PATH_CF_USAGE } from "@hx-aioa/protocol";
import { GET, ROWS_READ_DAY_LIMIT, ROWS_WRITE_DAY_LIMIT, WORKER_DAY_LIMIT } from "./constants";
import { cfCached } from "./cf-cache";
import { rest } from "./api-cf-storage";
import { cfTimeline } from "./api-cf-timeline";
import { capOn } from "./deploy-caps";
import type { Env } from "./env";
import { OWNER, type Route, route } from "./core";
import { fail, json } from "./http";

const GRAPHQL_URL = "https://api.cloudflare.com/client/v4/graphql";
const CACHE_MS = 10 * 60_000;
const DAY_MS = 86_400_000;
const ROWS = 100;

// 免费计划每日额度 (UTC 0 点重置), 见 docs/deploy/cf-usage.md
export const CF_LIMITS = [
  { key: "workerRequests", label: "Worker 请求", limit: WORKER_DAY_LIMIT, unit: "次" },
  { key: "doRequests", label: "DO 请求 (原始计数, 偏保守)", limit: 100_000, unit: "次" },
  { key: "doDuration", label: "DO 时长", limit: 13_000, unit: "GB-s" },
  { key: "rowsWritten", label: "行写入", limit: ROWS_WRITE_DAY_LIMIT, unit: "行" },
  { key: "rowsRead", label: "行读取", limit: ROWS_READ_DAY_LIMIT, unit: "行" },
  // D1 是整个账号共用的另一份行额度 (#762): HX-AIOA 不用 D1, 但别的 Worker 能把它用满
  { key: "d1RowsWritten", label: "D1 行写入 (全账号)", limit: ROWS_WRITE_DAY_LIMIT, unit: "行" },
  { key: "d1RowsRead", label: "D1 行读取 (全账号)", limit: ROWS_READ_DAY_LIMIT, unit: "行" },
] as const;

// DO 存储: 免费计划共 5 GB, 不按天重置
export const CF_STORAGE_LIMIT = 5 * 1024 ** 3;

// 返回形状在协议 cf-usage.ts; by: 按 worker 拆开的用量 (从大到小), 拆不了的项没有 by
export type { CfUsage };

const STORAGE_QUERY = `query($a: String!, $d: Date!) { viewer { accounts(filter: {accountTag: $a}) {
  durableObjectsStorageGroups(limit: 31, filter: {date_geq: $d}, orderBy: [date_DESC]) { dimensions { date } max { storedBytes } }
} } }`;

const QUERY = `query($a: String!, $s: Time!, $e: Time!) { viewer { accounts(filter: {accountTag: $a}) {
  workersInvocationsAdaptive(limit: ${ROWS}, filter: {datetime_geq: $s, datetime_leq: $e}) { sum { requests } }
  durableObjectsInvocationsAdaptiveGroups(limit: ${ROWS}, filter: {datetime_geq: $s, datetime_leq: $e}) { sum { requests } }
  durableObjectsPeriodicGroups(limit: ${ROWS}, filter: {datetime_geq: $s, datetime_leq: $e}) { sum { duration rowsRead rowsWritten } }
} } }`;

// 按 worker 拆: 请求按 scriptName 分组; DO 时长 / 行读写只能按命名空间分组, 再用命名空间列表对回 worker
const SPLIT_QUERY = `query($a: String!, $s: Time!, $e: Time!) { viewer { accounts(filter: {accountTag: $a}) {
  workersInvocationsAdaptive(limit: ${ROWS}, filter: {datetime_geq: $s, datetime_leq: $e}) { sum { requests } dimensions { scriptName } }
  durableObjectsInvocationsAdaptiveGroups(limit: ${ROWS}, filter: {datetime_geq: $s, datetime_leq: $e}) { sum { requests } dimensions { scriptName namespaceId } }
  durableObjectsPeriodicGroups(limit: ${ROWS}, filter: {datetime_geq: $s, datetime_leq: $e}) { sum { duration rowsRead rowsWritten } dimensions { namespaceId } }
} } }`;
const NS_SHORT = 6;

// D1 另查一次: 失败只缺 D1 两项, 不影响上面五项
const D1_QUERY = `query($a: String!, $s: Time!, $e: Time!) { viewer { accounts(filter: {accountTag: $a}) {
  d1AnalyticsAdaptiveGroups(limit: ${ROWS}, filter: {datetime_geq: $s, datetime_leq: $e}) { sum { rowsRead rowsWritten } dimensions { databaseId } }
} } }`;
const D1_SET = "d1AnalyticsAdaptiveGroups";

type Sum = Record<string, number | undefined>;
type DimGroups = { sum: Sum; dimensions?: Record<string, string | undefined> }[] | undefined;

/** 按维度累加成 名字 -> 用量, 名字由 nameOf 决定。 */
function byDim(g: DimGroups, k: string, dim: string, nameOf: (v: string) => string): { name: string; used: number }[] {
  const m = new Map<string, number>();
  for (const r of g ?? []) {
    const name = nameOf(r.dimensions?.[dim] ?? "");
    m.set(name, (m.get(name) ?? 0) + (r.sum[k] ?? 0));
  }
  return [...m]
    .map(([name, used]) => ({ name, used: Math.round(used) }))
    .filter((x) => x.used > 0)
    .sort((a, b) => b.used - a.used);
}

type Namespace = { id: string; script?: string; name?: string; class?: string };
type D1Db = { uuid: string; name?: string };

async function d1Groups(env: Env, vars: Record<string, string>): Promise<DimGroups> {
  const d = await gql<{ viewer?: { accounts?: Record<string, DimGroups>[] } }>(env, D1_QUERY, vars);
  return d.viewer?.accounts?.[0]?.[D1_SET] ?? [];
}

/** D1 按库拆分, 库名取不到时写 "库 xxxxxx"。 */
async function d1Split(env: Env, g: DimGroups): Promise<Record<string, { name: string; used: number }[]>> {
  const dbs = await rest<D1Db[]>(env, `/accounts/${env.CF_ACCOUNT_ID}/d1/database?per_page=100`).catch(() => [] as D1Db[]);
  const name = (v: string) => dbs.find((d) => d.uuid === v)?.name ?? (v ? `库 ${v.slice(0, NS_SHORT)}` : "其他");
  return { d1RowsWritten: byDim(g, "rowsWritten", "databaseId", name), d1RowsRead: byDim(g, "rowsRead", "databaseId", name) };
}

/** DO 请求按脚本 (#1423 Q0, 纯计算): 本部署 = Hub 类所在脚本, 再按类拆 Hub / HxoaWatcher; warden 单列, 不计入本部署小计。 */
export function doByScript(g: DimGroups, ns: Namespace[]): CfDoScripts {
  const self = ns.find((n) => n.class === CF_DO_HUB_CLASS)?.script;
  const out: CfDoScripts = { total: 0, self: 0, ...(self ? { script: self } : {}), hub: 0, watcher: 0, selfOther: 0, warden: 0, other: 0, others: [] };
  const others = new Map<string, number>();
  for (const r of g ?? []) {
    const n = r.sum.requests ?? 0;
    const script = r.dimensions?.scriptName ?? "";
    const cls = ns.find((x) => x.id === r.dimensions?.namespaceId)?.class;
    out.total += n;
    if (self && script === self) {
      out.self += n;
      if (cls === CF_DO_HUB_CLASS) out.hub += n;
      else if (cls === CF_DO_WATCHER_CLASS) out.watcher += n;
      else out.selfOther += n;
    } else if (script.startsWith(CF_WARDEN_PREFIX)) out.warden += n;
    else {
      out.other += n;
      others.set(script || "其他", (others.get(script || "其他") ?? 0) + n);
    }
  }
  out.others = [...others].map(([name, used]) => ({ name, used })).filter((x) => x.used > 0).sort((a, b) => b.used - a.used);
  return out;
}

type Split = { by: Record<string, { name: string; used: number }[]>; doScripts: CfDoScripts };

async function splitUsage(env: Env, vars: Record<string, string>): Promise<Split> {
  const [data, ns] = await Promise.all([
    gql<{ viewer?: { accounts?: Record<string, DimGroups>[] } }>(env, SPLIT_QUERY, vars),
    rest<Namespace[]>(env, `/accounts/${env.CF_ACCOUNT_ID}/workers/durable_objects/namespaces?per_page=100`).catch(() => [] as Namespace[]),
  ]);
  const acc = data.viewer?.accounts?.[0] ?? {};
  const script = (v: string) => v || "其他";
  const nsName = (v: string) => ns.find((n) => n.id === v)?.script ?? (v ? `命名空间 ${v.slice(0, NS_SHORT)}` : "其他");
  const periodic = acc.durableObjectsPeriodicGroups;
  const by = {
    workerRequests: byDim(acc.workersInvocationsAdaptive, "requests", "scriptName", script),
    doRequests: byDim(acc.durableObjectsInvocationsAdaptiveGroups, "requests", "scriptName", script),
    doDuration: byDim(periodic, "duration", "namespaceId", nsName),
    rowsWritten: byDim(periodic, "rowsWritten", "namespaceId", nsName),
    rowsRead: byDim(periodic, "rowsRead", "namespaceId", nsName),
  };
  return { by, doScripts: doByScript(acc.durableObjectsInvocationsAdaptiveGroups, ns) };
}
type Groups = { sum: Sum }[] | undefined;
const total = (g: Groups, k: string) => (g ?? []).reduce((n, r) => n + (r.sum[k] ?? 0), 0);

const CACHE_KEY = "usage";

export async function gql<T>(env: Env, query: string, variables: Record<string, string | string[]>): Promise<T> {
  const res = await fetch(GRAPHQL_URL, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env.CF_API_TOKEN}` },
    body: JSON.stringify({ query, variables }),
  });
  const body = (await res.json()) as { data?: T; errors?: { message: string }[] };
  if (!res.ok || body.errors?.length || !body.data) throw new Error(body.errors?.[0]?.message ?? `HTTP ${res.status}`);
  return body.data;
}

type StorageData = { viewer?: { accounts?: { durableObjectsStorageGroups?: { max: { storedBytes?: number } }[] }[] } };

const STORAGE_DAYS = 30;

// 存储另查一次: 失败不影响用量
async function storedBytes(env: Env, now: number): Promise<{ storedBytes?: number; error?: string }> {
  const day = new Date(now - DAY_MS * STORAGE_DAYS).toISOString().slice(0, 10);
  try {
    const d = await gql<StorageData>(env, STORAGE_QUERY, { a: env.CF_ACCOUNT_ID!, d: day });
    const rows = d.viewer?.accounts?.[0]?.durableObjectsStorageGroups ?? [];
    return rows.length ? { storedBytes: rows[0]!.max.storedBytes } : { error: "CF 暂无存储统计" };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

export async function cfUsage(env: Env, now = Date.now(), hubBytes?: number): Promise<CfUsage> {
  if (!env.CF_API_TOKEN || !env.CF_ACCOUNT_ID) return { configured: false };
  const live = (b: CfUsage): CfUsage => ({ ...b, storage: { limit: CF_STORAGE_LIMIT, ...b.storage, hubBytes } });
  return live(await cfCached(CACHE_KEY, CACHE_MS, now, () => loadUsage(env, now)));
}

function usedOf(acc: Record<string, Groups>): Record<string, number> {
  const d1 = acc[D1_SET];
  return {
    ...(d1 ? { d1RowsWritten: total(d1, "rowsWritten"), d1RowsRead: total(d1, "rowsRead") } : {}),
    workerRequests: total(acc.workersInvocationsAdaptive, "requests"),
    doRequests: total(acc.durableObjectsInvocationsAdaptiveGroups, "requests"),
    doDuration: Math.round(total(acc.durableObjectsPeriodicGroups, "duration")),
    rowsWritten: total(acc.durableObjectsPeriodicGroups, "rowsWritten"),
    rowsRead: total(acc.durableObjectsPeriodicGroups, "rowsRead"),
  };
}

/** [start, end) 之间的各项用量 (整个账号), 每日记录用; 不走缓存。 */
export async function cfUsageBetween(env: Env, start: number, end: number): Promise<Record<string, number>> {
  const vars = { a: env.CF_ACCOUNT_ID!, s: new Date(start).toISOString(), e: new Date(end - 1).toISOString() };
  const [data, d1] = await Promise.all([gql<{ viewer?: { accounts?: Record<string, Groups>[] } }>(env, QUERY, vars), d1Groups(env, vars).catch(() => undefined)]);
  return usedOf({ ...data.viewer?.accounts?.[0], ...(d1 ? { [D1_SET]: d1 } : {}) });
}

async function loadUsage(env: Env, now: number): Promise<CfUsage> {
  const start = new Date(Math.floor(now / DAY_MS) * DAY_MS);
  const vars = { a: env.CF_ACCOUNT_ID!, s: start.toISOString(), e: new Date(now).toISOString() };
  let split: string | undefined;
  const [data, stored, parts, d1] = await Promise.all([
    gql<{ viewer?: { accounts?: Record<string, Groups>[] } }>(env, QUERY, vars),
    storedBytes(env, now),
    // 拆分失败不影响总量
    splitUsage(env, vars).catch((e) => ((split = e instanceof Error ? e.message : String(e)), undefined)),
    d1Groups(env, vars).catch((e) => void console.error("D1 用量查询失败:", e)),
  ]);
  const used = usedOf({ ...data.viewer?.accounts?.[0], ...(d1 ? { [D1_SET]: d1 } : {}) });
  const d1Parts = d1 ? await d1Split(env, d1) : {};
  const items = CF_LIMITS.filter((l) => l.key in used).map((l) => {
    const by = parts?.by[l.key] ?? d1Parts[l.key];
    return { ...l, used: used[l.key] ?? 0, ...(by?.length ? { by } : {}) };
  });
  const out: CfUsage = { configured: true, at: now, day: start.toISOString().slice(0, 10), items, storage: { limit: CF_STORAGE_LIMIT, ...stored } };
  if (parts?.doScripts) out.doScripts = parts.doScripts;
  if (split) out.split = split;
  return out;
}

export const CF_ROUTES: Route[] = [
  route(GET, PATH_CF_SQL, OWNER, async (c) => {
    const m = c.core.meter;
    if (!m) return fail(503, "没有 SQL 计量");
    return json(await m.report(Date.now(), c.url.searchParams.get("prev") === "1"));
  }),
  route(GET, PATH_CF_USAGE, OWNER, async (c) => {
    const bucket = c.url.searchParams.get(CF_BUCKET_QUERY);
    if (bucket !== null && !isCfBucket(bucket)) return fail(400, `bucket 只能是 1h 或 30m`);
    try {
      const now = Date.now();
      if (!(await capOn(c.core, CAP_CF_QUOTA))) return json({ configured: false });
      const u = await cfUsage(c.core.env, now, c.core.dbSize());
      if (!bucket || !u.configured) return json(u);
      // 时段序列失败不影响全天用量
      const tl = await cfTimeline(c.core.env, bucket, now).then(
        (timeline) => ({ timeline }),
        (e) => ({ timelineError: e instanceof Error ? e.message : String(e) }),
      );
      return json({ ...u, ...tl });
    } catch (e) {
      return fail(502, `查询 CF 用量失败: ${e instanceof Error ? e.message : String(e)}`);
    }
  }),
];
