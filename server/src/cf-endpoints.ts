import { CF_EP_DAYS_Q, CF_EP_DIMS, type CfEndpoints, type CfEpCell, type CfEpDays, type CfEpDim, type CfEpHour, type CfEpStmt, type CfEpVps, type CfSqlReport, type CfSqlRow, isCfEpDays, PATH_CF_ENDPOINTS } from "@hx-aioa/protocol";
import { CF_LIMITS } from "./api-cf";
import { aop } from "./aop/run";
import { CF_BUDGET } from "./cf-budget";
import { type CfMeterRecord, DAY_MS, NS_CF_METER, daySeg, dayOf, epHourOf } from "./cf-meter-archive";
import { GET } from "./constants";
import { type Core, OWNER, type Route, route } from "./core";
import { vpsStore } from "./feed-store";
import { fail, json } from "./http";
import { WRITE_W } from "./sql-meter-hours";

// CF 额度页 "按接口" (#1504, 切点 cf.endpoints.read): 今天读 Hub 内存计量, 历史经 store.vps.call 列 aioa.cf_meter; 不碰 SQLite, 排行与满载在浏览器算
const DAY_PAGE = 48;
// 每个入口给几条最费的语句
const TOP_STMTS = 5;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const empty = (): CfEpCell => ({ n: 0, r: 0, w: 0, ms: 0, c: 0 });

/** 每个维度的每日红线: 免费额度 × 红线比例 (cf-budget)。 */
export function redLines(): Partial<Record<CfEpDim, number>> {
  const out: Partial<Record<CfEpDim, number>> = {};
  for (const d of CF_EP_DIMS) {
    const l = CF_LIMITS.find((x) => x.key === d);
    const b = CF_BUDGET[d];
    if (l && b) out[d] = l.limit * b.red;
  }
  return out;
}

/** 今天按入口合计: 次数取 entries, 行读写取 byEntry (不受语句封顶), 时长与冷唤醒取今天的小时桶。 */
export function todayOf(rep: CfSqlReport, hours: CfEpHour[], dayStart: number): Record<string, CfEpCell> {
  const out: Record<string, CfEpCell> = {};
  const at = (e: string) => (out[e] ??= empty());
  for (const [e, n] of Object.entries(rep.entries ?? {})) at(e).n = n;
  for (const [e, x] of Object.entries(rep.byEntry ?? {})) Object.assign(at(e), { r: x.r, w: x.w });
  if (!rep.byEntry) for (const r of rep.rows) Object.assign(at(r.entry), { r: at(r.entry).r + r.r, w: at(r.entry).w + r.w });
  for (const h of hours)
    if (h.at >= dayStart)
      for (const [e, x] of Object.entries(h.e)) {
        at(e).ms += x.ms;
        at(e).c += x.c;
      }
  return out;
}

/** 今天每个入口最费的几条语句, 按行读 + 50 × 行写排。 */
export function topStmts(rows: CfSqlRow[], top = TOP_STMTS): Record<string, CfEpStmt[]> {
  const by: Record<string, CfEpStmt[]> = {};
  for (const r of rows) (by[r.entry] ??= []).push({ stmt: r.stmt, n: r.n, r: r.r, w: r.w, ...(r.plugin ? { plugin: r.plugin } : {}) });
  for (const k of Object.keys(by)) by[k] = by[k]!.sort((a, b) => b.r + WRITE_W * b.w - (a.r + WRITE_W * a.w)).slice(0, top);
  return by;
}

/** 一天的归档, 按游标翻完。 */
async function listDay(core: Core, day: string): Promise<CfMeterRecord[]> {
  const out: CfMeterRecord[] = [];
  for (let since = 0; ; ) {
    const page = await vpsStore(core, NS_CF_METER, { op: "list", seg: daySeg(day), since, limit: DAY_PAGE });
    const rows = page.records ?? [];
    out.push(...rows.map((r) => r.value as CfMeterRecord));
    if (!page.more || !rows.length) return out;
    since = rows.at(-1)!.rev;
  }
}

/** 窗口里的归档 (每天一段并行列), 与内存小时桶合并: 同一小时内存的优先 (还在涨的当前小时只在内存)。 */
export function mergeHours(mem: CfEpHour[], old: CfMeterRecord[], from: number): CfEpHour[] {
  const by = new Map<number, CfEpHour>();
  for (const r of old) if (r.at >= from) by.set(r.at, { at: r.at, e: r.e });
  for (const h of mem) if (h.at >= from) by.set(h.at, h);
  return [...by.values()].sort((a, b) => a.at - b.at);
}

/** core:meter-and-vps: 今天 + 历史; VPS 不在线时只回今天, vps.on 为假并写原因。 */
export async function endpointsCore(core: Core, x: { days: CfEpDays; now: number }): Promise<{ report: CfEndpoints }> {
  const rep = await core.meter!.report(x.now, false, false);
  const dayStart = Math.floor(x.now / DAY_MS) * DAY_MS;
  const from = dayStart - (x.days - 1) * DAY_MS;
  const mem = (rep.hours ?? []).map(epHourOf);
  const days = Array.from({ length: x.days }, (_, i) => dayOf(from + i * DAY_MS));
  let vps: CfEpVps;
  let old: CfMeterRecord[] = [];
  try {
    old = (await Promise.all(days.map((d) => listDay(core, d)))).flat();
    const last = Math.max(0, ...old.map((r) => r.arc ?? 0));
    vps = { on: true, ...(last ? { archivedAt: last } : {}) };
  } catch (e) {
    vps = { on: false, reason: errText(e) };
  }
  const hours = mergeHours(mem, vps.on ? old : [], vps.on ? from : dayStart);
  const report: CfEndpoints = { day: rep.day, at: x.now, since: rep.since, days: x.days, today: todayOf(rep, hours, dayStart), stmts: topStmts(rep.rows), hours, red: redLines(), vps };
  return { report };
}

export const CF_ENDPOINT_ROUTES: Route[] = [
  route(GET, PATH_CF_ENDPOINTS, OWNER, async (c) => {
    const raw = c.url.searchParams.get(CF_EP_DAYS_Q);
    const days = raw === null ? 1 : Number(raw);
    if (!isCfEpDays(days)) return fail(400, "days 只能是 1 或 7");
    if (!c.core.meter) return fail(503, "没有 SQL 计量");
    const out = await aop.run(c.core, "cf.endpoints.read", { uid: c.core.users.ownerId(), days, now: Date.now() }, (x) => endpointsCore(c.core, x));
    return json(out.report);
  }),
];
