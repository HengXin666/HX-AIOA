import type { CfCover, CfCoverHour, CfObjectStatus, CfObjectUse, CfRW, CfSqlHour, CfSqlPart, CfSqlReport } from "@hx-aioa/protocol";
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
// #1387: 按 15 分钟桶拆, 好跟各实例的计量窗口对齐
const OBJ_LIMIT = 5000;
const Q_MS = 15 * 60_000;
const HOUR_MS = 3_600_000;
const SHOW = 8;
// 账单里读写过的子号 Hub 才去要它的计量, 最多这么多个 (每个是一次 DO 请求)
const SUB_MAX = 10;
const ID_SHORT = 6;
const MAIN = "主 Hub";
const WATCHER = "HxoaWatcher";

const OBJ_QUERY = `query($a: String!, $s: Time!, $e: Time!) { viewer { accounts(filter: {accountTag: $a}) {
  durableObjectsPeriodicGroups(limit: ${OBJ_LIMIT}, filter: {datetime_geq: $s, datetime_leq: $e}) { sum { duration rowsRead rowsWritten } dimensions { namespaceId objectId datetimeFifteenMinutes } }
} } }`;

type Group = { sum: { duration?: number; rowsRead?: number; rowsWritten?: number }; dimensions: { namespaceId: string; objectId: string; datetimeFifteenMinutes?: string } };
type Namespace = { id: string; script?: string; class?: string };
// buckets: 15 分钟桶 (at 桶起点毫秒, d 时长)
export type BilledBucket = { at: number; r: number; w: number; d: number };
export type BilledObject = { ns: string; cls: string; id: string; rowsRead: number; rowsWritten: number; duration: number; buckets?: BilledBucket[] };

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
    const o = m.get(id) ?? { ns, cls: nss.find((n) => n.id === ns)?.class ?? "", id, rowsRead: 0, rowsWritten: 0, duration: 0, buckets: [] };
    const b = { at: Date.parse(g.dimensions.datetimeFifteenMinutes ?? "") || start, r: g.sum.rowsRead ?? 0, w: g.sum.rowsWritten ?? 0, d: g.sum.duration ?? 0 };
    o.rowsRead += b.r;
    o.rowsWritten += b.w;
    o.duration += b.d;
    o.buckets!.push(b);
    m.set(id, o);
  }
  return [...m.values()];
}

type Named = { name: string; rep: CfSqlReport };

/** 几个实例的计量并成一份: 非主 Hub 的入口名前带 [实例], parts 列每个实例的合计。 */
export function mergeReports(main: CfSqlReport, others: Named[]): CfSqlReport {
  const tag = (name: string, k: string) => `[${name}] ${k}`;
  const out: CfSqlReport = { ...main, rows: [...main.rows], entries: { ...main.entries }, ms: { ...(main.ms ?? {}) }, hours: mergeHours(main.hours ?? [], []), parts: [partOf(MAIN, main)] };
  for (const { name, rep } of others) {
    out.rows.push(...rep.rows.map((r) => ({ ...r, entry: tag(name, r.entry) })));
    for (const [k, n] of Object.entries(rep.entries)) out.entries[tag(name, k)] = n;
    for (const [k, n] of Object.entries(rep.ms ?? {})) out.ms![tag(name, k)] = n;
    out.hours = mergeHours(out.hours ?? [], (rep.hours ?? []).map((h) => ({ ...h, entries: Object.fromEntries(Object.entries(h.entries).map(([k, n]) => [tag(name, k), n])), rows: h.rows.map((r) => ({ ...r, entry: tag(name, r.entry) })) })));
    out.wakes += rep.wakes;
    out.rowsRead += rep.rowsRead;
    out.rowsWritten += rep.rowsWritten;
    out.parts!.push(partOf(name, rep));
  }
  out.rows.sort((a, b) => b.r - a.r || b.w - a.w);
  out.plugins = pluginUse(out.rows);
  const seen = mergeSeen([{ name: "", seen: main.seen }, ...others.map((o) => ({ name: o.name, seen: o.rep.seen }))], tag);
  if (seen) out.seen = seen;
  return out;
}

/** 一个实例的合计, 带计量起点, 丢段, 来源 (#1387)。 */
function partOf(name: string, r: CfSqlReport): CfSqlPart {
  return { name, wakes: r.wakes, rowsRead: r.rowsRead, rowsWritten: r.rowsWritten, since: r.since, ...(r.gaps ? { gaps: r.gaps } : {}), ...(r.restores ? { restores: r.restores } : {}) };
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

export type CoverIn = { billed: { name: string; o: BilledObject; status: CfObjectStatus }[]; parts: CfSqlPart[]; hours: CfSqlHour[]; at: number; mainName?: string };

const q15 = (ms: number) => Math.floor(ms / Q_MS) * Q_MS;
const rw = (): CfRW => ({ r: 0, w: 0 });
const ratio = (a: number, b: number) => (b ? a / b : 0);

/**
 * 对账 (#1387): 同窗口覆盖率 = 计量合计 / 各对象计量窗口内的账单。已计量对象窗口为 [since 取整 15 分钟, at], 其余用主 Hub 窗口;
 * 起点前的账单记 outside, 未计量对象窗口内的记 unmetered, 落在丢段里的记 lost; 按小时对上计量, 反推每次唤醒的底噪。
 */
export function coverOf({ billed, parts, hours, at, mainName = MAIN }: CoverIn): CfCover {
  const metered = new Map(parts.map((p) => [p.name, p]));
  const mainSince = q15(metered.get(mainName)?.since ?? 0);
  const outside = rw();
  const unmetered = rw();
  const lost = rw();
  const byHour = new Map<number, CfRW>();
  const objs = billed.map(({ name, o, status }) => {
    const p = status === "metered" ? metered.get(name) : undefined;
    const from = p ? q15(p.since ?? 0) : mainSince;
    // 老数据没有桶: 整天当窗口内
    const buckets = o.buckets?.length ? o.buckets : [{ at: from, r: o.rowsRead, w: o.rowsWritten, d: o.duration }];
    const win = rw();
    const gone = rw();
    for (const b of buckets) {
      if (b.at > at) continue;
      if (b.at < from) {
        if (p) (outside.r += b.r), (outside.w += b.w);
        continue;
      }
      win.r += b.r;
      win.w += b.w;
      if (!p) continue;
      const h = Math.floor(b.at / HOUR_MS) * HOUR_MS;
      const x = byHour.get(h) ?? rw();
      x.r += b.r;
      x.w += b.w;
      byHour.set(h, x);
      if ((p.gaps ?? []).some((g) => b.at < g.to && b.at + Q_MS > g.from)) (gone.r += b.r), (gone.w += b.w);
    }
    if (p) (lost.r += gone.r), (lost.w += gone.w);
    else (unmetered.r += win.r), (unmetered.w += win.w);
    const use: CfObjectUse = {
      name,
      rowsRead: o.rowsRead,
      rowsWritten: o.rowsWritten,
      duration: Math.round(o.duration),
      ...(p ? { meteredRead: p.rowsRead, meteredWritten: p.rowsWritten } : {}),
      status,
      windowRead: win.r,
      windowWritten: win.w,
      ...(p && (gone.r || gone.w) ? { lostRead: gone.r, lostWritten: gone.w } : {}),
    };
    return use;
  });
  const sum = (k: "windowRead" | "windowWritten" | "rowsRead" | "rowsWritten") => objs.reduce((n, x) => n + x[k], 0);
  const mr = parts.reduce((n, p) => n + p.rowsRead, 0);
  const mw = parts.reduce((n, p) => n + p.rowsWritten, 0);
  const hourly: CfCoverHour[] = [];
  const meterHours = new Map(hours.map((h) => [h.at, h]));
  for (let h = Math.floor(mainSince / HOUR_MS) * HOUR_MS; h <= at; h += HOUR_MS) {
    const b = byHour.get(h);
    const m = meterHours.get(h);
    if (!b && !m) continue;
    hourly.push({ at: h, billedRead: b?.r ?? 0, billedWritten: b?.w ?? 0, meteredRead: m?.rowsRead ?? 0, meteredWritten: m?.rowsWritten ?? 0, wakes: m?.wakes ?? 0 });
  }
  const wakes = hourly.reduce((n, h) => n + h.wakes, 0);
  const perWake = wakes
    ? { r: hourly.reduce((n, h) => n + h.billedRead - h.meteredRead, 0) / wakes, w: hourly.reduce((n, h) => n + h.billedWritten - h.meteredWritten, 0) / wakes }
    : undefined;
  // 前几个大头 + 所有没计量的 (有账单的), 盲区不藏
  const objects = objs
    .sort((a, b) => b.rowsRead - a.rowsRead)
    .filter((x, i) => i < SHOW || (x.status !== "metered" && (x.rowsRead > 0 || x.rowsWritten > 0)));
  const billedRead = sum("windowRead");
  const billedWritten = sum("windowWritten");
  const billedReadAll = sum("rowsRead");
  const billedWrittenAll = sum("rowsWritten");
  return {
    read: ratio(mr, billedRead),
    write: ratio(mw, billedWritten),
    billedRead,
    billedWritten,
    readAll: ratio(mr, billedReadAll),
    writeAll: ratio(mw, billedWrittenAll),
    billedReadAll,
    billedWrittenAll,
    window: { since: mainSince, at },
    outside,
    unmetered,
    lost,
    hourly,
    ...(perWake ? { perWake } : {}),
    objects,
  };
}

/** 主 Hub 的计量 + HxoaWatcher + 账单里活跃的子号 Hub, 并给出对账; 没配 CF 令牌时只合并计量, 不对账。 */
export async function meterAll(core: Core, own: CfSqlReport, prev: boolean, now: number): Promise<{ sql: CfSqlReport; cover?: CfCover; coverError?: string }> {
  const env = core.env;
  const others: Named[] = [];
  const watch = env.HXOA_WATCH;
  let watched = false;
  if (watch) {
    const rep = await watch.get(watch.idFromName(WATCHER_NAME)).meterReport(prev).catch(() => null);
    if (rep) others.push({ name: WATCHER, rep });
    watched = !!rep;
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
  const got = new Set<string>();
  for (const x of active) {
    const rep = await env.HUB.get(env.HUB.idFromName(USER_HUB_PREFIX + x.u!.id)).meterReport(prev).catch(() => null);
    if (rep) others.push({ name: x.name, rep });
    if (rep) got.add(x.o.id);
  }
  const picked = new Set(active.map((x) => x.o.id));
  // #1387: 每个账单对象标状态, 没计量的也进分母
  const statusOf = (x: (typeof named)[number]): CfObjectStatus => {
    if (x.o.id === main) return "metered";
    if (x.o.id === watcher) return watched ? "metered" : "failed";
    if (!x.u) return "no-user";
    if (!picked.has(x.o.id)) return "capped";
    return got.has(x.o.id) ? "metered" : "failed";
  };
  const sql = mergeReports(own, others);
  const billedIn = named.map((x) => ({ name: x.name, o: x.o, status: statusOf(x) }));
  return { sql, cover: coverOf({ billed: billedIn, parts: sql.parts ?? [], hours: sql.hours ?? [], at: prev ? end : now }) };
}
