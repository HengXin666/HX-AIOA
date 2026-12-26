import { QUANT_DAY_MS, quantDayOf, type QuantDayBody } from "@hx-aioa/protocol";

// 每日汇总 (#1736): 调度与回执各一天一行 (群 -> 第几小时 -> 计数), 让 "比上一个 3 天" 成立; 一行只写一次, 读一遍后常驻内存
const TABLE = "CREATE TABLE IF NOT EXISTS quant_day (day TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (day, kind)) WITHOUT ROWID";
const PUT = "INSERT INTO quant_day (day, kind, body) VALUES (?, ?, ?) ON CONFLICT (day, kind) DO NOTHING";
// 留 30 天, 比上一期只用到 6 天前
const KEEP_DAYS = 30;
export type QuantKind = "dispatch" | "receipt";
export type QuantDay = { day: string; body: QuantDayBody };

const mem = new WeakMap<SqlStorage, Map<QuantKind, Map<string, QuantDayBody>>>();

/** 建表并读进内存: Hub 的 init 里先跑一次 (#1751), 请求里只剩内存判断。 */
export const quantDaySchema = (sql: SqlStorage): void => void daysOf(sql, "dispatch");

function daysOf(sql: SqlStorage, kind: QuantKind): Map<string, QuantDayBody> {
  let by = mem.get(sql);
  if (!by) {
    sql.exec(TABLE);
    by = new Map();
    for (const r of sql.exec<{ day: string; kind: string; body: string }>("SELECT day, kind, body FROM quant_day").toArray()) {
      const m = by.get(r.kind as QuantKind) ?? by.set(r.kind as QuantKind, new Map()).get(r.kind as QuantKind)!;
      m.set(r.day, JSON.parse(r.body) as QuantDayBody);
    }
    mem.set(sql, by);
  }
  return by.get(kind) ?? by.set(kind, new Map()).get(kind)!;
}

/** 某天 (UTC) 的起点。 */
export const dayStartOf = (t: number): number => Math.floor(t / QUANT_DAY_MS) * QUANT_DAY_MS;

/** 记下一天; 已有就不动 (幂等, 并发两次也只留先到的那份)。 */
export function putQuantDay(sql: SqlStorage, kind: QuantKind, dayStart: number, body: QuantDayBody): void {
  const m = daysOf(sql, kind);
  const day = quantDayOf(dayStart);
  if (m.has(day)) return;
  sql.exec(PUT, day, kind, JSON.stringify(body));
  m.set(day, body);
  const cut = quantDayOf(dayStart - KEEP_DAYS * QUANT_DAY_MS);
  for (const d of m.keys()) if (d < cut) (m.delete(d), sql.exec("DELETE FROM quant_day WHERE day = ? AND kind = ?", d, kind));
}

export const hasQuantDay = (sql: SqlStorage, kind: QuantKind, dayStart: number): boolean => daysOf(sql, kind).has(quantDayOf(dayStart));

/** [from, to) 涉及的天里已记下的; 缺的天由调用方判断能不能比。 */
export function quantDays(sql: SqlStorage, kind: QuantKind, from: number, to: number): { days: QuantDay[]; complete: boolean } {
  const m = daysOf(sql, kind);
  const days: QuantDay[] = [];
  let complete = true;
  for (let t = dayStartOf(from); t < to; t += QUANT_DAY_MS) {
    const day = quantDayOf(t);
    const body = m.get(day);
    if (body) days.push({ day, body });
    else complete = false;
  }
  return { days, complete };
}
