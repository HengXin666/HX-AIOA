import type { CfCover, CfObjectUse, CfSqlHour, CfSqlReport } from "@hx-aioa/protocol";
import { USER_HUB_PREFIX } from "../accounts/constants";
import { gql } from "../api-cf";
import { rest } from "../api-cf-storage";
import { cfCached } from "../cf-cache";
import { HUB_NAME } from "../constants";
import type { Core } from "../core";
import { WATCHER_NAME } from "../hxoa/watch-core";
import { mergeSeen, pluginUse } from "../sql-meter";

// 计量对账 (#1165): 账单按 DO 对象拆, 和各实例的 SQL 计量逐个对; 只在跑 ctx cf 时查一次, 缓存 10 分钟, 不轮询
const DAY_MS = 86_400_000;
const CACHE_MS = 10 * 60_000;
const OBJ_LIMIT = 1000;
const SHOW = 8;
// 账单里读写过的子号 Hub 才去要它的计量, 最多这么多个 (每个是一次 DO 请求)
const SUB_MAX = 5;
const ID_SHORT = 6;
const MAIN = "主 Hub";
const WATCHER = "HxoaWatcher";

const OBJ_QUERY = `query($a: String!, $s: Time!, $e: Time!) { viewer { accounts(filter: {accountTag: $a}) {
  durableObjectsPeriodicGroups(limit: ${OBJ_LIMIT}, filter: {datetime_geq: $s, datetime_leq: $e}) { sum { duration rowsRead rowsWritten } dimensions { namespaceId objectId } }
} } }`;

type Group = { sum: { duration?: number; rowsRead?: number; rowsWritten?: number }; dimensions: { namespaceId: string; objectId: string } };
type Namespace = { id: string; script?: string; class?: string };
export type BilledObject = { ns: string; cls: string; id: string; rowsRead: number; rowsWritten: number; duration: number };

/** [start, end) 本 Worker 各 DO 对象的账单 (主 Hub 所在命名空间的同一脚本)。 */
async function billedObjects(core: Core, start: number, end: number): Promise<BilledObject[]> {
  const env = core.env;
  const vars = { a: env.CF_ACCOUNT_ID!, s: new Date(start).toISOString(), e: new Date(end - 1).toISOString() };
  const [data, nss] = await Promise.all([
    gql<{ viewer?: { accounts?: { durableObjectsPeriodicGroups?: Group[] }[] } }>(env, OBJ_QUERY, vars),
    rest<Namespace[]>(env, `/accounts/${env.CF_ACCOUNT_ID}/workers/durable_objects/namespaces?per_page=100`).catch(() => [] as Namespace[]),
  ]);
  const groups = data.viewer?.accounts?.[0]?.durableObjectsPeriodicGroups ?? [];
  const main = env.HUB.idFromName(HUB_NAME).toString();
  const hubNs = groups.find((g) => g.dimensions.objectId === main)?.dimensions.namespaceId;
  const script = nss.find((n) => n.id === hubNs)?.script;
  const ours = new Set(nss.filter((n) => script && n.script === script).map((n) => n.id));
  if (hubNs) ours.add(hubNs);
  const m = new Map<string, BilledObject>();
  for (const g of groups) {
    const { namespaceId: ns, objectId: id } = g.dimensions;
    if (!ours.has(ns)) continue;
    const o = m.get(id) ?? { ns, cls: nss.find((n) => n.id === ns)?.class ?? "", id, rowsRead: 0, rowsWritten: 0, duration: 0 };
    o.rowsRead += g.sum.rowsRead ?? 0;
    o.rowsWritten += g.sum.rowsWritten ?? 0;
    o.duration += g.sum.duration ?? 0;
    m.set(id, o);
  }
  return [...m.values()];
}

type Named = { name: string; rep: CfSqlReport };

/** 几个实例的计量并成一份: 非主 Hub 的入口名前带 [实例], parts 列每个实例的合计。 */
export function mergeReports(main: CfSqlReport, others: Named[]): CfSqlReport {
  const tag = (name: string, k: string) => `[${name}] ${k}`;
  const out: CfSqlReport = { ...main, rows: [...main.rows], entries: { ...main.entries }, ms: { ...(main.ms ?? {}) }, hours: mergeHours(main.hours ?? [], []), parts: [{ name: MAIN, wakes: main.wakes, rowsRead: main.rowsRead, rowsWritten: main.rowsWritten }] };
  for (const { name, rep } of others) {
    out.rows.push(...rep.rows.map((r) => ({ ...r, entry: tag(name, r.entry) })));
    for (const [k, n] of Object.entries(rep.entries)) out.entries[tag(name, k)] = n;
    for (const [k, n] of Object.entries(rep.ms ?? {})) out.ms![tag(name, k)] = n;
    out.hours = mergeHours(out.hours ?? [], (rep.hours ?? []).map((h) => ({ ...h, entries: Object.fromEntries(Object.entries(h.entries).map(([k, n]) => [tag(name, k), n])), rows: h.rows.map((r) => ({ ...r, entry: tag(name, r.entry) })) })));
    out.wakes += rep.wakes;
    out.rowsRead += rep.rowsRead;
    out.rowsWritten += rep.rowsWritten;
    out.parts!.push({ name, wakes: rep.wakes, rowsRead: rep.rowsRead, rowsWritten: rep.rowsWritten });
  }
  out.rows.sort((a, b) => b.r - a.r || b.w - a.w);
  out.plugins = pluginUse(out.rows);
  const seen = mergeSeen([{ name: "", seen: main.seen }, ...others.map((o) => ({ name: o.name, seen: o.rep.seen }))], tag);
  if (seen) out.seen = seen;
  return out;
}

/** 小时桶合并 (#1342): 同一小时相加, 入口与语句行并列 (非主 Hub 的已带 [实例] 前缀)。 */
export function mergeHours(a: CfSqlHour[], b: CfSqlHour[]): CfSqlHour[] {
  const m = new Map<number, CfSqlHour>();
  for (const h of [...a, ...b]) {
    const o = m.get(h.at) ?? { at: h.at, wakes: 0, rowsRead: 0, rowsWritten: 0, entries: {}, rows: [] };
    o.wakes += h.wakes;
    o.rowsRead += h.rowsRead;
    o.rowsWritten += h.rowsWritten;
    for (const [k, n] of Object.entries(h.entries)) o.entries[k] = (o.entries[k] ?? 0) + n;
    const rows = new Map(o.rows.map((r) => [`${r.entry}\u0001${r.stmt}\u0001${r.plugin ?? ""}`, r]));
    for (const r of h.rows) {
      const k = `${r.entry}\u0001${r.stmt}\u0001${r.plugin ?? ""}`;
      const x = rows.get(k);
      if (x) {
        x.n += r.n;
        x.r += r.r;
        x.w += r.w;
      } else rows.set(k, { ...r });
    }
    o.rows = [...rows.values()].sort((x, y) => y.r - x.r || y.w - x.w);
    m.set(h.at, o);
  }
  return [...m.values()].sort((x, y) => x.at - y.at);
}

/** 账单对象配上名字与它的计量; read / write = 计量合计 / 账单合计。 */
export function coverOf(billed: { name: string; o: BilledObject }[], parts: { name: string; rowsRead: number; rowsWritten: number }[]): CfCover {
  const metered = new Map(parts.map((p) => [p.name, p]));
  const billedRead = billed.reduce((n, b) => n + b.o.rowsRead, 0);
  const billedWritten = billed.reduce((n, b) => n + b.o.rowsWritten, 0);
  const mr = parts.reduce((n, p) => n + p.rowsRead, 0);
  const mw = parts.reduce((n, p) => n + p.rowsWritten, 0);
  const objects: CfObjectUse[] = billed
    .sort((a, b) => b.o.rowsRead - a.o.rowsRead)
    .slice(0, SHOW)
    .map(({ name, o }) => {
      const p = metered.get(name);
      return { name, rowsRead: o.rowsRead, rowsWritten: o.rowsWritten, duration: Math.round(o.duration), ...(p ? { meteredRead: p.rowsRead, meteredWritten: p.rowsWritten } : {}) };
    });
  return { read: billedRead ? mr / billedRead : 0, write: billedWritten ? mw / billedWritten : 0, billedRead, billedWritten, objects };
}

/** 主 Hub 的计量 + HxoaWatcher + 账单里活跃的子号 Hub, 并给出对账; 没配 CF 令牌时只合并计量, 不对账。 */
export async function meterAll(core: Core, own: CfSqlReport, prev: boolean, now: number): Promise<{ sql: CfSqlReport; cover?: CfCover; coverError?: string }> {
  const env = core.env;
  const others: Named[] = [];
  const watch = env.HXOA_WATCH;
  if (watch) {
    const rep = await watch.get(watch.idFromName(WATCHER_NAME)).meterReport(prev).catch(() => null);
    if (rep) others.push({ name: WATCHER, rep });
  }
  if (!env.CF_API_TOKEN || !env.CF_ACCOUNT_ID) return { sql: mergeReports(own, others) };
  const end = prev ? Math.floor(now / DAY_MS) * DAY_MS : now;
  const start = prev ? end - DAY_MS : Math.floor(now / DAY_MS) * DAY_MS;
  let billed: BilledObject[];
  try {
    billed = await cfCached(`do-objects:${prev ? "prev" : "now"}:${new Date(start).toISOString().slice(0, 10)}`, CACHE_MS, now, () => billedObjects(core, start, end));
  } catch (e) {
    return { sql: mergeReports(own, others), coverError: e instanceof Error ? e.message : String(e) };
  }
  const main = env.HUB.idFromName(HUB_NAME).toString();
  const watcher = watch?.idFromName(WATCHER_NAME).toString();
  const subs = new Map((core.users.list?.() ?? []).filter((u) => u.role !== "owner").map((u) => [env.HUB.idFromName(USER_HUB_PREFIX + u.id).toString(), u]));
  const named = billed.map((o) => {
    const u = subs.get(o.id);
    const name = o.id === main ? MAIN : o.id === watcher ? WATCHER : u ? `子号 Hub ${u.name}` : `${o.cls || "DO"} ${o.id.slice(0, ID_SHORT)}`;
    return { name, o, u };
  });
  // 子号只取账单量最大的几个 (#1344): 不排序时取到谁看账单返回顺序, 大头可能被漏掉
  const active = named.filter((x) => x.u && (x.o.rowsRead > 0 || x.o.rowsWritten > 0)).sort((a, b) => b.o.rowsRead + b.o.rowsWritten - (a.o.rowsRead + a.o.rowsWritten)).slice(0, SUB_MAX);
  for (const x of active) {
    const rep = await env.HUB.get(env.HUB.idFromName(USER_HUB_PREFIX + x.u!.id)).meterReport(prev).catch(() => null);
    if (rep) others.push({ name: x.name, rep });
  }
  const sql = mergeReports(own, others);
  return { sql, cover: coverOf(named, sql.parts ?? []) };
}
