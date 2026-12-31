import { HANDOFF_KEEP_DAYS, QUANT_CLEAN_FROM, QUANT_DAY_MS, quantDayOf, type HandoffDayBody, type QuantDayBody } from "@hx-aioa/protocol";

// 每日汇总 (#1736): 调度与回执各一天一行 (群 -> 第几小时 -> 计数), 让 "比上一个 3 天" 成立; 交接 (#2420) 一天一行按件的样本, VPS 存不进时才写这里; 一行只写一次, 头一次用到时读留存天数内的行后常驻内存
const TABLE = "CREATE TABLE IF NOT EXISTS quant_day (day TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (day, kind)) WITHOUT ROWID";
const PUT = "INSERT INTO quant_day (day, kind, body) VALUES (?, ?, ?) ON CONFLICT (day, kind) DO NOTHING";
// 留存按类: 调度与回执比上一期只用到 6 天前, 留 8 天; 交接要攒 14 天出分布, 留 30 天
const KEEP_DAYS = { dispatch: 8, receipt: 8, handoff: HANDOFF_KEEP_DAYS } as const;
const LOAD = "SELECT day, kind, body FROM quant_day WHERE day >= ?";
const DROP = "DELETE FROM quant_day WHERE kind = ? AND day < ?";
export type QuantKind = keyof typeof KEEP_DAYS;
const KEEP_MAX = Math.max(...Object.values(KEEP_DAYS));
const cutOf = (dayStart: number, keep: number): string => quantDayOf(dayStart - keep * QUANT_DAY_MS);
type BodyOf<K extends QuantKind> = K extends "handoff" ? HandoffDayBody : QuantDayBody;
export type QuantDay<K extends QuantKind = "dispatch"> = { day: string; body: BodyOf<K> };

const mem = new WeakMap<SqlStorage, Map<QuantKind, Map<string, unknown>>>();

/** 建表: Hub 的 init 里先跑一次 (#1751); 行不在 init 里读, 免得每次冷唤醒都读 (只有看统计, 人员池的那次唤醒才读)。 */
export const quantDaySchema = (sql: SqlStorage): void => void sql.exec(TABLE);

function daysOf<K extends QuantKind>(sql: SqlStorage, kind: K): Map<string, BodyOf<K>> {
  let by = mem.get(sql);
  if (!by) {
    sql.exec(TABLE);
    by = new Map();
    for (const r of sql.exec<{ day: string; kind: string; body: string }>(LOAD, cutOf(dayStartOf(Date.now()), KEEP_MAX)).toArray()) {
      const k = r.kind as QuantKind;
      if (r.day < cutOf(dayStartOf(Date.now()), KEEP_DAYS[k] ?? 0)) continue;
      const m = by.get(k) ?? by.set(k, new Map()).get(k)!;
      m.set(r.day, JSON.parse(r.body));
    }
    mem.set(sql, by);
  }
  return (by.get(kind) ?? by.set(kind, new Map()).get(kind)!) as Map<string, BodyOf<K>>;
}

/** 某天 (UTC) 的起点。 */
export const dayStartOf = (t: number): number => Math.floor(t / QUANT_DAY_MS) * QUANT_DAY_MS;

/** 记下一天; 已有就不动 (幂等, 并发两次也只留先到的那份); 同口径起记日 (QUANT_CLEAN_FROM) 之前的天不记。 */
export function putQuantDay<K extends QuantKind>(sql: SqlStorage, kind: K, dayStart: number, body: BodyOf<K>): void {
  if (dayStart < QUANT_CLEAN_FROM) return;
  const m = daysOf(sql, kind);
  const day = quantDayOf(dayStart);
  if (m.has(day)) return;
  sql.exec(PUT, day, kind, JSON.stringify(body));
  m.set(day, body);
  const cut = cutOf(dayStart, KEEP_DAYS[kind]);
  for (const d of m.keys()) if (d < cut) m.delete(d);
  sql.exec(DROP, kind, cut);
}

export const hasQuantDay = (sql: SqlStorage, kind: QuantKind, dayStart: number): boolean => dayStart < QUANT_CLEAN_FROM || daysOf(sql, kind).has(quantDayOf(dayStart));

/** [from, to) 涉及的天里已记下的; 缺的天由调用方判断能不能比; 起记日之前的天 (库里旧口径回补的行, 留存到期自删) 当缺。 */
export function quantDays<K extends QuantKind>(sql: SqlStorage, kind: K, from: number, to: number): { days: QuantDay<K>[]; complete: boolean } {
  const m = daysOf(sql, kind);
  const days: QuantDay<K>[] = [];
  let complete = true;
  for (let t = dayStartOf(from); t < to; t += QUANT_DAY_MS) {
    const day = quantDayOf(t);
    const body = t < QUANT_CLEAN_FROM ? undefined : m.get(day);
    if (body) days.push({ day, body });
    else complete = false;
  }
  return { days, complete };
}
