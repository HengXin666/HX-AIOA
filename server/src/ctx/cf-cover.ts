import type { CfCover, CfCoverHour, CfCoverPart, CfExplain, CfExplainHour, CfObjectStatus, CfObjectUse, CfRW, CfSqlHour, CfSqlPart, CfSqlReport } from "@hx-aioa/protocol";
import { backBy, tapeBack, waeQuery } from "../sql-meter-tape";
import { gql } from "../api-cf";
import { rest } from "../api-cf-storage";
import { cfCached } from "../cf-cache";
import { mainHubId, userHub, userHubId, watcher as watcherOf, watcherId } from "../bus/hub-bus";
import type { Core } from "../core";
import { mergeSeen, pluginUse } from "../sql-meter";
import { mergeRest, sumInto } from "../sql-meter-hours";
import { durationOf } from "./cf-duration";
import { mergeHourInto, mergeWho } from "../sql-meter-who";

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

export type Group = { sum: { duration?: number; rowsRead?: number; rowsWritten?: number }; dimensions: { namespaceId: string; objectId: string; datetimeFifteenMinutes?: string } };
export type Namespace = { id: string; script?: string; class?: string };
type GqlData = { viewer?: { accounts?: { durableObjectsPeriodicGroups?: Group[] }[] } };
// buckets: 15 分钟桶 (at 桶起点毫秒, d 时长)
export type BilledBucket = { at: number; r: number; w: number; d: number };
export type BilledObject = { ns: string; cls: string; id: string; rowsRead: number; rowsWritten: number; duration: number; buckets?: BilledBucket[] };
// #1394: 缓存里存的账单, 带版本与取数时刻; granular 为 false 时没有 15 分钟桶, 只能报全天口径
export type Billed = { v: 2; fetchedAt: number; granular: boolean; objects: BilledObject[] };

/** 缓存里的账单能不能用 (#1394): 老形状 (数组, 没版本, 说有桶却没 buckets) 都不要, 直接重取。 */
export function validBilled(x: unknown): x is Billed {
  const b = x as Billed | null;
  if (!b || typeof b !== "object" || Array.isArray(b) || b.v !== 2 || !Array.isArray(b.objects) || typeof b.fetchedAt !== "number") return false;
  return !b.granular || b.objects.every((o) => Array.isArray(o.buckets));
}

/** 账单分组 → 本 Worker 的各 DO 对象 (纯计算, #1394)。缺 15 分钟时间, 解析不出, 或早于 start 的就整份 granular=false, 不拿 start 顶替。 */
export function objectsOf(groups: Group[], mainId: string, nss: Namespace[], start: number): { objects: BilledObject[]; granular: boolean } {
  const hubNs = groups.find((g) => g.dimensions.objectId === mainId)?.dimensions.namespaceId;
  const script = nss.find((n) => n.id === hubNs)?.script;
  const ours = new Set(nss.filter((n) => script && n.script === script).map((n) => n.id));
  if (hubNs) ours.add(hubNs);
  const m = new Map<string, BilledObject>();
  let granular = true;
  for (const g of groups) {
    const { namespaceId: ns, objectId: id } = g.dimensions;
    if (!ours.has(ns)) continue;
    const o = m.get(id) ?? { ns, cls: nss.find((n) => n.id === ns)?.class ?? "", id, rowsRead: 0, rowsWritten: 0, duration: 0, buckets: [] };
    const at = Date.parse(g.dimensions.datetimeFifteenMinutes ?? "");
    if (!Number.isFinite(at) || at < start) granular = false;
    const b = { at, r: g.sum.rowsRead ?? 0, w: g.sum.rowsWritten ?? 0, d: g.sum.duration ?? 0 };
    o.rowsRead += b.r;
    o.rowsWritten += b.w;
    o.duration += b.d;
    o.buckets!.push(b);
    m.set(id, o);
  }
  const objects = [...m.values()].map((o) => (granular ? { ...o, buckets: o.buckets!.sort((a, b) => a.at - b.at) } : { ns: o.ns, cls: o.cls, id: o.id, rowsRead: o.rowsRead, rowsWritten: o.rowsWritten, duration: o.duration }));
  return { objects, granular };
}

/** [start, end) 本 Worker 各 DO 对象的账单 (主 Hub 所在命名空间的同一脚本)。按 15 分钟拆的查询出错就退回不拆的, 记 granular=false。 */
async function billedObjects(env: CfSrc["env"], start: number, end: number): Promise<Billed> {
  const vars = { a: env.CF_ACCOUNT_ID!, s: new Date(start).toISOString(), e: new Date(end - 1).toISOString() };
  const [data, nss] = await Promise.all([
    gql<GqlData>(env, OBJ_QUERY, vars).catch(() => gql<GqlData>(env, OBJ_QUERY.replace(" datetimeFifteenMinutes", ""), vars)),
    rest<Namespace[]>(env, `/accounts/${env.CF_ACCOUNT_ID}/workers/durable_objects/namespaces?per_page=100`).catch(() => [] as Namespace[]),
  ]);
  const fetchedAt = Date.now();
  const { objects, granular } = objectsOf(data.viewer?.accounts?.[0]?.durableObjectsPeriodicGroups ?? [], mainHubId(env).toString(), nss, start);
  return { v: 2, fetchedAt, granular, objects };
}

type Named = { name: string; rep: CfSqlReport };

/** 几个实例的计量并成一份: 非主 Hub 的入口名前带 [实例], parts 列每个实例的合计。 */
export function mergeReports(main: CfSqlReport, others: Named[]): CfSqlReport {
  const tag = (name: string, k: string) => `[${name}] ${k}`;
  const out: CfSqlReport = { ...main, rows: [...main.rows], entries: { ...main.entries }, ms: { ...(main.ms ?? {}) }, hours: mergeHours(main.hours ?? [], []), parts: [partOf(MAIN, main)], ...(main.rest ? { rest: mergeRest({}, main.rest) } : {}) };
  for (const { name, rep } of others) {
    out.rows.push(...rep.rows.map((r) => ({ ...r, entry: tag(name, r.entry) })));
    // #1493: 溢出按入口也带 [实例] 前缀
    if (rep.rest) out.rest = mergeRest(out.rest ?? {}, rep.rest, (k) => tag(name, k));
    for (const [k, n] of Object.entries(rep.entries)) out.entries[tag(name, k)] = n;
    for (const [k, n] of Object.entries(rep.ms ?? {})) out.ms![tag(name, k)] = n;
    out.hours = mergeHours(out.hours ?? [], (rep.hours ?? []).map((h) => ({ ...h, entries: Object.fromEntries(Object.entries(h.entries).map(([k, n]) => [tag(name, k), n])), rows: h.rows.map((r) => ({ ...r, entry: tag(name, r.entry) })), ...(h.rest ? { rest: mergeRest({}, h.rest, (k) => tag(name, k)) } : {}), ...(h.act ? { act: Object.fromEntries(Object.entries(h.act).map(([k, x]) => [tag(name, k), x])) } : {}) })));
    out.wakes += rep.wakes;
    out.rowsRead += rep.rowsRead;
    out.rowsWritten += rep.rowsWritten;
    out.parts!.push(partOf(name, rep));
    // #1519: 按谁分账同一个 谁 相加 (令牌跨实例是同一把)
    if (rep.byWho) out.byWho = mergeWho({ ...(out.byWho ?? {}) }, rep.byWho);
  }
  out.rows.sort((a, b) => b.r - a.r || b.w - a.w);
  out.plugins = pluginUse(out.rows);
  const seen = mergeSeen([{ name: "", seen: main.seen }, ...others.map((o) => ({ name: o.name, seen: o.rep.seen }))], tag);
  if (seen) out.seen = seen;
  return out;
}

/** 一个实例的合计, 带计量起点, 丢段, 来源 (#1387)。 */
function partOf(name: string, r: CfSqlReport): CfSqlPart {
  return { name, wakes: r.wakes, rowsRead: r.rowsRead, rowsWritten: r.rowsWritten, since: r.since, ...(r.gaps ? { gaps: r.gaps } : {}), ...(r.restores ? { restores: r.restores } : {}), ...(r.tape ? { tape: r.tape, tapePoints: r.tapePoints ?? 0 } : {}) };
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
    // 时长 (#1406): 各实例各自是一个 DO, 账单分开计, 活跃毫秒直接相加; 入口已带 [实例] 前缀
    if (h.actMs !== undefined) o.actMs = (o.actMs ?? 0) + h.actMs;
    if (h.cold) o.cold = (o.cold ?? 0) + h.cold;
    if (h.alarmW) o.alarmW = (o.alarmW ?? 0) + h.alarmW;
    // 续命 (#23241): 各实例各自计, 直接相加
    if (h.keepMs !== undefined) o.keepMs = (o.keepMs ?? 0) + h.keepMs;
    for (const [k, n] of Object.entries(h.keep ?? {})) (o.keep ??= {})[k] = (o.keep[k] ?? 0) + n;
    for (const [k, n] of Object.entries(h.hold ?? {})) (o.hold ??= {})[k] = (o.hold[k] ?? 0) + n;
    for (const [k, n] of Object.entries(h.holdSite ?? {})) (o.holdSite ??= {})[k] = (o.holdSite[k] ?? 0) + n;
    // 链式空档 (#1800): 各实例各算, 直接相加
    if (h.chainMs !== undefined) o.chainMs = (o.chainMs ?? 0) + h.chainMs;
    if (h.gaps) o.gaps = h.gaps.map((n, i) => n + (o.gaps?.[i] ?? 0));
    for (const [k, n] of Object.entries(h.solo ?? {})) (o.solo ??= {})[k] = (o.solo[k] ?? 0) + n;
    if (h.restMs !== undefined) o.restMs = (o.restMs ?? 0) + h.restMs;
    for (const [k, n] of Object.entries(h.soloCls ?? {})) (o.soloCls ??= {})[k] = (o.soloCls[k] ?? 0) + n;
    for (const [k, x] of Object.entries(h.act ?? {})) {
      const a = ((o.act ??= {})[k] ??= { ms: 0, c: 0, e: 0 });
      a.ms += x.ms;
      a.c += x.c;
      a.e = Math.max(a.e, x.e);
    }
    const rows = new Map(o.rows.map((r) => [`${r.entry}\u0001${r.stmt}\u0001${r.plugin ?? ""}`, r]));
    for (const r of h.rows) {
      const k = `${r.entry}\u0001${r.stmt}\u0001${r.plugin ?? ""}`;
      const x = rows.get(k);
      if (x) sumInto(x, r);
      else rows.set(k, { ...r });
    }
    o.rows = [...rows.values()].sort((x, y) => y.r - x.r || y.w - x.w);
    if (h.rest) o.rest = mergeRest(o.rest ?? {}, h.rest);
    mergeHourInto(o, h);
    m.set(h.at, o);
  }
  return [...m.values()].sort((x, y) => x.at - y.at);
}

// #1394: billAt 账单取数时刻, granular 账单有没有 15 分钟桶, prev 前一天 (整天已结算), dayEnd 该 UTC 日末
export type CoverIn = {
  billed: { name: string; o: BilledObject; status: CfObjectStatus }[];
  parts: CfSqlPart[];
  hours: CfSqlHour[];
  at: number;
  billAt: number;
  granular: boolean;
  prev?: boolean;
  dayEnd?: number;
  mainName?: string;
};

// GraphQL 分析数据滞后余量
export const LAG_MS = 20 * 60_000;
const q15 = (ms: number) => Math.floor(ms / Q_MS) * Q_MS;
const hourOf = (ms: number) => Math.floor(ms / HOUR_MS) * HOUR_MS;
const rw = (): CfRW => ({ r: 0, w: 0 });
const add = (x: CfRW, r: number, w: number) => ((x.r += r), (x.w += w));
const ratio = (a: number, b: number) => (b ? a / b : 0);
// #1396: 每小时列几个计量大头; 留一法至少要这么多个其他有唤醒的小时
const TOP_N = 3;
const LOO_MIN = 2;
const utcMin = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace("T", " ");

// #1399: 已计量对象的一个账单桶落在哪: 计量起点前 / 修前不可比 / 修后可比已结算 / 结算点之后 (含 at 与日末之后的, 好让账本相加等于全天)
type Slot = "outside" | "incomparable" | "comparable" | "unsettled";
const sumRW = (xs: CfRW[]): CfRW => xs.reduce((n, x) => ({ r: n.r + x.r, w: n.w + x.w }), rw());
const meterOf = (h: CfSqlHour | undefined): CfRW => ({ r: h?.rowsRead ?? 0, w: h?.rowsWritten ?? 0 });

/** 修前小时 (#1399): 小时桶里有一行不带 ret。#1397 起每行都带 ret, 修前写过的行合并后永久不带 (sumInto), 不加状态也认得出。 */
const preFix = (h: CfSqlHour) => h.rows.some((x) => x.ret === undefined);

/** 该小时的语句行加上溢出 rest (#1493, 键为入口), 按入口合计时用。 */
const withRest = (h: CfSqlHour | undefined): { entry: string; r: number; w: number }[] => [...(h?.rows ?? []), ...Object.entries(h?.rest ?? {}).map(([entry, x]) => ({ entry, r: x.r, w: x.w }))];

/** 该小时计量按实例拆 (#1399): 带 [实例] 前缀的行 (含溢出 rest, #1493) 归该实例, 其余 (含没拆成行的) 归主 Hub, 相加等于该小时合计。 */
function meterParts(h: CfSqlHour | undefined, names: string[], mainName: string): Map<string, CfRW> {
  const m = new Map<string, CfRW>();
  for (const x of withRest(h)) {
    const n = names.find((k) => k !== mainName && x.entry.startsWith(`[${k}] `));
    if (n) add(m.get(n) ?? m.set(n, rw()).get(n)!, x.r, x.w);
  }
  const others = sumRW([...m.values()]);
  m.set(mainName, { r: (h?.rowsRead ?? 0) - others.r, w: (h?.rowsWritten ?? 0) - others.w });
  return m;
}

/** 各实例并列, 只留有量的, 按 names 顺序。 */
function partsOf(names: string[], billed: Map<string, CfRW> | undefined, metered: Map<string, CfRW>): CfCoverPart[] {
  return names
    .map((name) => ({ name, billed: { ...(billed?.get(name) ?? rw()) }, metered: { ...(metered.get(name) ?? rw()) } }))
    .filter((p) => p.billed.r || p.billed.w || p.metered.r || p.metered.w);
}

/**
 * 对账 (#1387, #1394, #1399): 覆盖率 = 修后可比已结算小时的计量 / 同一批小时的账单。账单和计量切在同一个结算点 settledAt:
 * 当天取 (账单取数时刻 - 滞后余量) 往前的整点, 前一天取日末; 已计量对象窗口起点为 since 取整 15 分钟, 其余用主 Hub 窗口。
 * 修前小时 (#1397 前计量有回退丢数) 不可比: 可比段从窗口内最后一个修前小时的下一个整点起, 修前已结算的单列 incomparable。
 * 全天账单逐项进 ledger (相加等于全天); 账单没有 15 分钟桶时只给 ledger.day (mode day), 没有可比已结算小时时 mode pending, 都不编覆盖率。
 */
export function coverOf({ billed, parts, hours, at, billAt, granular, prev = false, dayEnd = Number.POSITIVE_INFINITY, mainName = MAIN }: CoverIn): CfCover {
  const metered = new Map(parts.map((p) => [p.name, p]));
  const names = [mainName, ...parts.map((p) => p.name).filter((n) => n !== mainName)];
  const mainSince = q15(metered.get(mainName)?.since ?? 0);
  const startHour = hourOf(mainSince);
  const day = sumRW(billed.map((x) => ({ r: x.o.rowsRead, w: x.o.rowsWritten })));
  // 账单说有桶也得每个对象真有, 否则按没有算
  const fine = granular && billed.every((x) => Array.isArray(x.o.buckets));
  const settledAt = prev ? dayEnd : Math.min(hourOf(q15(billAt - LAG_MS)), hourOf(at));
  // 计量小时桶按整点对齐: 只取 [主 Hub 起点所在整点, 日末), 更早的是前一天带过来的
  const meterHours = new Map(hours.filter((h) => h.at >= startHour && h.at < dayEnd).map((h) => [h.at, h]));
  const comparableFrom = Math.max(startHour, ...[...meterHours.values()].filter(preFix).map((h) => h.at + HOUR_MS));
  const slotOf = (t: number, from: number): Slot => {
    if (t > at || t >= dayEnd) return "unsettled";
    if (t < from || hourOf(t) < startHour) return "outside";
    if (t >= settledAt) return "unsettled";
    return hourOf(t) < comparableFrom ? "incomparable" : "comparable";
  };
  const ledger = { outside: rw(), incomparable: rw(), comparable: rw(), unsettled: rw(), unmetered: rw() };
  const unmetered = rw();
  const lost = rw();
  // 每小时按实例的账单 (只已计量对象, 计量起点后到 at 为止)
  const byHour = new Map<number, Map<string, CfRW>>();
  // #1511: 每小时的回收丢段账单, 满载推算单列峰值小时的 lost
  const lostHour = new Map<number, CfRW>();
  // #1663: 丢段落在的 15 分钟桶里也有丢段外、已进入口的计量; 先按对象按小时记整桶账单, 出了小时对账再封顶到该对象该小时的残差 (账单 - 计量)
  const goneAt = new Map<string, Map<number, CfRW>>();
  const objs = billed.map(({ name, o, status }) => {
    const p = status === "metered" ? metered.get(name) : undefined;
    const from = p ? q15(p.since ?? 0) : mainSince;
    const win = rw();
    for (const b of fine ? o.buckets! : []) {
      const slot = slotOf(b.at, from);
      if (p) {
        add(ledger[slot], b.r, b.w);
        if (slot !== "outside" && b.at <= at && b.at < dayEnd) {
          const h = byHour.get(hourOf(b.at)) ?? byHour.set(hourOf(b.at), new Map()).get(hourOf(b.at))!;
          add(h.get(name) ?? h.set(name, rw()).get(name)!, b.r, b.w);
        }
      }
      if (slot !== "comparable") continue;
      add(win, b.r, b.w);
      if (p && (p.gaps ?? []).some((g) => b.at < g.to && b.at + Q_MS > g.from)) {
        const m = goneAt.get(name) ?? goneAt.set(name, new Map()).get(name)!;
        add(m.get(hourOf(b.at)) ?? m.set(hourOf(b.at), rw()).get(hourOf(b.at))!, b.r, b.w);
      }
    }
    if (!p) {
      add(unmetered, win.r, win.w);
      add(ledger.unmetered, o.rowsRead, o.rowsWritten);
    }
    const use: CfObjectUse = {
      name,
      rowsRead: o.rowsRead,
      rowsWritten: o.rowsWritten,
      duration: Math.round(o.duration),
      ...(p ? { meteredRead: p.rowsRead, meteredWritten: p.rowsWritten } : {}),
      status,
      windowRead: win.r,
      windowWritten: win.w,
    };
    return use;
  });
  // #1663: 丢段只认该小时该对象的残差, 整桶里已进入口的那份记 lostIn (不算没归属)
  const lostIn = rw();
  const inHour = new Map<number, CfRW>();
  // #1749: 残差里能从计量流水补回的 (丢段时间窗里写进 WAE 的增量) 记 lostBack, 只剩尾巴进 lost
  const lostBack = rw();
  const backHour = new Map<number, CfRW>();
  const meterParted = new Map<number, Map<string, CfRW>>();
  for (const use of objs) {
    for (const [h, raw] of goneAt.get(use.name) ?? []) {
      const parts = meterParted.get(h) ?? meterParted.set(h, meterParts(meterHours.get(h), names, mainName)).get(h)!;
      const bill = byHour.get(h)?.get(use.name) ?? rw();
      const met = parts.get(use.name) ?? rw();
      const cap = { r: Math.min(raw.r, Math.max(0, bill.r - met.r)), w: Math.min(raw.w, Math.max(0, bill.w - met.w)) };
      const tape = metered.get(use.name)?.tapeBack?.hours[String(h)];
      const back = { r: Math.min(cap.r, tape?.r ?? 0), w: Math.min(cap.w, tape?.w ?? 0) };
      const g = { r: cap.r - back.r, w: cap.w - back.w };
      if (back.r || back.w) (add(lostBack, back.r, back.w), add(backHour.get(h) ?? backHour.set(h, rw()).get(h)!, back.r, back.w));
      use.lostRead = (use.lostRead ?? 0) + g.r;
      use.lostWritten = (use.lostWritten ?? 0) + g.w;
      add(lost, g.r, g.w);
      add(lostHour.get(h) ?? lostHour.set(h, rw()).get(h)!, g.r, g.w);
      add(lostIn, raw.r - cap.r, raw.w - cap.w);
      add(inHour.get(h) ?? inHour.set(h, rw()).get(h)!, raw.r - cap.r, raw.w - cap.w);
    }
  }
  for (const use of objs) {
    if (use.lostRead || use.lostWritten) continue;
    delete use.lostRead;
    delete use.lostWritten;
  }
  // 前几个大头 + 所有没计量的 (有账单的), 盲区不藏
  const objects = [...objs]
    .sort((a, b) => b.rowsRead - a.rowsRead)
    .filter((x, i) => i < SHOW || (x.status !== "metered" && (x.rowsRead > 0 || x.rowsWritten > 0)));
  const lostBy = backBy(parts, comparableFrom, settledAt, mainName);
  const base = { window: { since: mainSince, at }, billAt, comparableFrom, objects, outside: ledger.outside, unmetered, lost, ...(lostIn.r || lostIn.w ? { lostIn } : {}), ...(lostBack.r || lostBack.w ? { lostBack, ...(lostBy.length ? { lostBy } : {}) } : {}) };
  const none = { read: 0, write: 0, billedRead: 0, billedWritten: 0 };
  if (!fine) {
    const reason = "账单没有 15 分钟桶 (旧缓存或接口不给), 拆不出时段, 不报覆盖率";
    return { ...base, ...none, mode: "day", reason, settledAt: billAt, ledger: { day }, outside: rw(), unmetered: rw(), lost: rw(), unsettled: { meterRead: 0, meterWritten: 0, billRead: 0, billWritten: 0 }, hourly: [] };
  }
  const meterIn = (lo: number, hi: number) => sumRW([...meterHours.values()].filter((h) => h.at >= lo && h.at < hi).map(meterOf));
  const num = meterIn(comparableFrom, settledAt);
  const incTo = Math.min(comparableFrom, settledAt);
  const incomparable = incTo > startHour ? { billed: { ...ledger.incomparable }, metered: meterIn(startHour, incTo), from: startHour, to: incTo } : undefined;
  const hourly: CfCoverHour[] = [];
  const last = Math.max(-1, ...byHour.keys(), ...meterHours.keys());
  for (let h = startHour; h <= last; h += HOUR_MS) {
    const b = byHour.get(h);
    const m = meterHours.get(h);
    if (!b && !m) continue;
    const bill = sumRW([...(b?.values() ?? [])]);
    hourly.push({
      at: h,
      billedRead: bill.r,
      billedWritten: bill.w,
      meteredRead: m?.rowsRead ?? 0,
      meteredWritten: m?.rowsWritten ?? 0,
      wakes: m?.wakes ?? 0,
      settled: h + HOUR_MS <= settledAt,
      comparable: h >= comparableFrom,
      parts: partsOf(names, b, meterParts(m, names, mainName)),
      ...(lostHour.has(h) ? { lost: { ...lostHour.get(h)! } } : {}),
      ...(inHour.has(h) ? { lostIn: { ...inHour.get(h)! } } : {}),
      ...(backHour.has(h) ? { lostBack: { ...backHour.get(h)! } } : {}),
    });
  }
  // 唤醒底噪与解释只拿可比已结算的小时, 至少两个有唤醒的小时才给底噪
  const done = hourly.filter((h) => h.settled && h.comparable);
  const wakes = done.reduce((n, h) => n + h.wakes, 0);
  const perWake = done.filter((h) => h.wakes > 0).length >= 2
    ? { r: done.reduce((n, h) => n + h.billedRead - h.meteredRead, 0) / wakes, w: done.reduce((n, h) => n + h.billedWritten - h.meteredWritten, 0) / wakes }
    : undefined;
  const billedRead = objs.reduce((n, x) => n + x.windowRead, 0);
  const billedWritten = objs.reduce((n, x) => n + x.windowWritten, 0);
  const late = meterIn(settledAt, Number.POSITIVE_INFINITY);
  const unsettled = { meterRead: late.r, meterWritten: late.w, billRead: ledger.unsettled.r, billWritten: ledger.unsettled.w };
  const pending = comparableFrom >= settledAt;
  const duration = durationOf({ billed: billed.map((x) => ({ o: x.o, metered: x.status === "metered" })), hours, hourly, startHour, settledAt, at, dayEnd });
  const reason = !prev && settledAt <= startHour
    ? `还没有已结算的整点 (计量 ${utcMin(mainSince)} UTC 起, 账单截至 ${utcMin(billAt)} UTC)`
    : `已结算的整点都是修前小时 (${utcMin(startHour)}–${utcMin(incTo)} UTC, 计量有回退丢数, 不可比), 还没有修后可比的已结算整点 (修后从 ${utcMin(comparableFrom)} UTC 起, 账单结算到 ${utcMin(settledAt)} UTC)`;
  return {
    ...base,
    mode: pending ? "pending" : "window",
    ...(pending ? { reason, ...none } : { read: ratio(num.r, billedRead), write: ratio(num.w, billedWritten), billedRead, billedWritten }),
    settledAt,
    ledger: { day, ...ledger },
    ...(incomparable ? { incomparable } : {}),
    unsettled,
    hourly,
    ...(perWake ? { perWake } : {}),
    duration,
    ...(pending ? {} : { explain: explainOf(done, meterHours, { r: billedRead, w: billedWritten }, num, unmetered) }),
  };
}

/** 该小时计量行 (含溢出 rest, #1493) 按入口合计, 先按写 (找写的大头) 再按读, 取前 TOP_N。 */
export function topOf(h: CfSqlHour | undefined): { entry: string; r: number; w: number }[] {
  const m = new Map<string, CfRW>();
  for (const x of withRest(h)) add(m.get(x.entry) ?? m.set(x.entry, rw()).get(x.entry)!, x.r, x.w);
  return [...m].map(([entry, v]) => ({ entry, ...v })).sort((a, b) => b.w - a.w || b.r - a.r).slice(0, TOP_N);
}

/**
 * 解释口径 (#1396): 唤醒底噪按留一法估, 本小时用其他可比已结算小时的每唤醒残差率, 不拿自己反推自己; 封顶到本小时残差。
 * 估算单列, 不进 read/write; 剩下的是剩余盲区 (带符号, 计量落到后一小时时可为负), 总盲区含未计量对象。
 */
export function explainOf(done: CfCoverHour[], meterHours: Map<number, CfSqlHour>, billed: CfRW, metered: CfRW, unmetered: CfRW): CfExplain {
  const woke = done.filter((h) => h.wakes > 0);
  // #1749: 从流水补回的丢段先扣掉, 剩下的才估唤醒底噪与盲区
  const gap = (h: CfCoverHour): CfRW => ({ r: h.billedRead - h.meteredRead - (h.lostBack?.r ?? 0), w: h.billedWritten - h.meteredWritten - (h.lostBack?.w ?? 0) });
  const back = sumRW(done.map((h) => h.lostBack ?? rw()));
  const estimate = rw();
  let guessed = false;
  const hours: CfExplainHour[] = done.map((h) => {
    const others = woke.filter((o) => o.at !== h.at);
    const g = gap(h);
    const est = rw();
    if (h.wakes > 0 && others.length >= LOO_MIN) {
      const n = others.reduce((s, o) => s + o.wakes, 0);
      const rate = (k: "r" | "w") => Math.max(0, others.reduce((s, o) => s + gap(o)[k], 0) / n);
      est.r = Math.min(Math.max(0, g.r), Math.round(rate("r") * h.wakes));
      est.w = Math.min(Math.max(0, g.w), Math.round(rate("w") * h.wakes));
      guessed = true;
    }
    add(estimate, est.r, est.w);
    const m = { r: h.meteredRead, w: h.meteredWritten };
    return { at: h.at, billed: { r: h.billedRead, w: h.billedWritten }, metered: m, estimate: est, blind: { r: g.r - est.r, w: g.w - est.w }, top: topOf(meterHours.get(h.at)), parts: h.parts };
  });
  // 各实例在这些小时的合计 (#1399), 看得出哪个实例的残差大
  const byName = new Map<string, CfCoverPart>();
  for (const p of done.flatMap((h) => h.parts)) {
    const o = byName.get(p.name) ?? byName.set(p.name, { name: p.name, billed: rw(), metered: rw() }).get(p.name)!;
    add(o.billed, p.billed.r, p.billed.w);
    add(o.metered, p.metered.r, p.metered.w);
  }
  // 扫描多读 (#1396): 只算带 ret 的行, 老数据不补
  const scan = { read: 0, returned: 0 };
  for (const h of done) for (const x of meterHours.get(h.at)?.rows ?? []) if (x.ret !== undefined) ((scan.read += x.r), (scan.returned += x.ret));
  const basis = guessed
    ? `唤醒底噪按留一法估: 每小时用其他 ${woke.length - 1} 个已结算小时的每唤醒残差率 × 本小时唤醒, 封顶到本小时残差`
    : `有唤醒的已结算小时少于 ${LOO_MIN + 1} 个, 唤醒底噪不估, 残差全列剩余盲区`;
  return {
    read: ratio(metered.r + back.r + estimate.r, billed.r),
    write: ratio(metered.w + back.w + estimate.w, billed.w),
    billed: { ...billed },
    metered: { ...metered },
    ...(back.r || back.w ? { back } : {}),
    estimate,
    blind: { r: billed.r - metered.r - back.r - estimate.r, w: billed.w - metered.w - back.w - estimate.w },
    unmetered: { ...unmetered },
    ...(scan.read ? { scan } : {}),
    basis,
    hours,
    parts: [...byName.values()],
  };
}

/** 账单对象 (#1394 新键 + 验形状, 老形状直接重取); Worker 预取 (#23111) 与主 Hub 共用。 */
export const billFor = (env: CfSrc["env"], prev: boolean, now: number): Promise<{ bill: Billed } | { error: string }> => {
  const end = prev ? Math.floor(now / DAY_MS) * DAY_MS : now;
  const start = prev ? end - DAY_MS : Math.floor(now / DAY_MS) * DAY_MS;
  const load = () => billedObjects(env, start, end);
  return cfCached<unknown>(`do-objects-v2:${prev ? "prev" : "now"}:${new Date(start).toISOString().slice(0, 10)}`, CACHE_MS, now, load)
    .then(async (hit) => ({ bill: validBilled(hit) ? hit : await load() }))
    .catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) }));
};
// 对账只要 env 与子号名单 (#23111); pre 是 Worker 先取好的账单与 Watcher 计量, 给了就不在主 Hub 里等
export type CfSrc = { env: Core["env"]; users: { id: string; name: string; role: string }[]; pre?: { bill?: { bill: Billed } | { error: string }; watch?: CfSqlReport | null } };
/** 主 Hub 的计量 + HxoaWatcher + 账单里活跃的子号 Hub, 并给出对账; 没配 CF 令牌时只合并计量, 不对账。 */
export async function meterAllOf(src: CfSrc, own: CfSqlReport, prev: boolean, now: number): Promise<{ sql: CfSqlReport; cover?: CfCover; coverError?: string }> {
  const env = src.env;
  const others: Named[] = [];
  const watch = watcherOf(env);
  const on = !!(env.CF_API_TOKEN && env.CF_ACCOUNT_ID);
  const end = prev ? Math.floor(now / DAY_MS) * DAY_MS : now;
  const start = prev ? end - DAY_MS : Math.floor(now / DAY_MS) * DAY_MS;
  const billP = on ? (src.pre?.bill ? Promise.resolve(src.pre.bill) : billFor(env, prev, now)) : null; // #1906: 与 Watcher 计量一起等
  const wrep = src.pre && "watch" in src.pre ? (src.pre.watch ?? null) : watch ? await watch.meterReport(prev).catch(() => null) : null;
  if (wrep) others.push({ name: WATCHER, rep: wrep });
  const watched = !!wrep;
  if (!billP) return { sql: mergeReports(own, others) };
  const billed0 = await billP;
  if ("error" in billed0) return { sql: mergeReports(own, others), coverError: billed0.error };
  const bill = billed0.bill;
  const main = mainHubId(env).toString();
  const watcher = watcherId(env)?.toString();
  const subs = new Map(src.users.filter((u) => u.role !== "owner").map((u) => [userHubId(env, u.id).toString(), u]));
  const billed = bill.objects;
  const named = billed.map((o) => {
    const u = subs.get(o.id);
    const name = o.id === main ? MAIN : o.id === watcher ? WATCHER : u ? `子号 Hub ${u.name}` : `${o.cls || "DO"} ${o.id.slice(0, ID_SHORT)}`;
    return { name, o, u };
  });
  // 子号只取账单量最大的几个 (#1344): 不排序时取到谁看账单返回顺序, 大头可能被漏掉
  const active = named.filter((x) => x.u && (x.o.rowsRead > 0 || x.o.rowsWritten > 0)).sort((a, b) => b.o.rowsRead + b.o.rowsWritten - (a.o.rowsRead + a.o.rowsWritten)).slice(0, SUB_MAX);
  const got = new Set<string>();
  // #1906: 几个子号 Hub 的计量一起取, 按账单量的顺序并进来 (原来逐个等)
  const reps = await Promise.all(active.map((x) => userHub(env, x.u!.id).meterReport(prev).catch(() => null)));
  active.forEach((x, i) => void (reps[i] && (others.push({ name: x.name, rep: reps[i] }), got.add(x.o.id))));
  const picked = new Set(active.map((x) => x.o.id));
  // #1387: 每个账单对象标状态, 没计量的也进分母
  const statusOf = (x: (typeof named)[number]): CfObjectStatus => {
    if (x.o.id === main) return "metered";
    if (x.o.id === watcher) return watched ? "metered" : "failed";
    if (!x.u) return "no-user";
    if (!picked.has(x.o.id)) return "capped";
    return got.has(x.o.id) ? "metered" : "failed";
  };
  const merged = mergeReports(own, others);
  // #1749: 有丢段的实例按丢段时间窗查一次计量流水, 按入口补回 (只在有人跑 ctx cf 时查, 每次 1 个 WAE 查询)
  const back = await tapeBack(merged.parts ?? [], waeQuery(env));
  const sql = { ...merged, parts: back.parts };
  const billedIn = named.map((x) => ({ name: x.name, o: x.o, status: statusOf(x) }));
  const cover = coverOf({ billed: billedIn, parts: sql.parts, hours: sql.hours ?? [], at: prev ? end : now, billAt: bill.fetchedAt, granular: bill.granular, prev, dayEnd: prev ? end : start + DAY_MS });
  return { sql, cover: back.error ? { ...cover, tapeError: back.error } : cover };
}
