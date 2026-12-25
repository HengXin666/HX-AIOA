import type { CfSqlHour, CfSqlRow } from "@hx-aioa/protocol";

// SQL 计量小时桶 (#1342): 最近 26 小时按入口+语句的增量, 跟当天累计一起落同一行 KV, 不新增落库次数。
// 每 3 小时检查点拿它算间隔增量与按速率推算全天, 不用靠两次快照相减。
const HOUR_MS = 3_600_000;
const HOURS_KEEP_MS = 26 * HOUR_MS;
const MAX_HOUR_ROWS = 80;
const OTHER = "其他";
export const SEP = "\u0001";
export const REST = `${OTHER}${SEP}${OTHER}`;

type Acc = { n: number; r: number; w: number; ret?: number };

// 行的键: 入口, 语句, 插件 (有才带)
export const rowKey = (entry: string, stmt: string, plugin = "") => (plugin ? `${entry}${SEP}${stmt}${SEP}${plugin}` : `${entry}${SEP}${stmt}`);
export const weight = (r: Acc) => r.r + r.w;

export function smallest(map: Map<string, CfSqlRow>): [string, CfSqlRow] | null {
  let min: [string, CfSqlRow] | null = null;
  for (const e of map) if (e[0] !== REST && (!min || weight(e[1]) < weight(min[1]))) min = e;
  return min;
}

/** r 累加进 o; ret (#1396) 两边都有 (或 o 还是空的) 才累加, 老数据缺 ret 就保持缺, 不补。 */
export function sumInto(o: Acc, r: Acc): void {
  const empty = !o.n && !o.r && !o.w && o.ret === undefined;
  if (r.ret !== undefined && (empty || o.ret !== undefined)) o.ret = (o.ret ?? 0) + r.ret;
  else delete o.ret;
  o.n += r.n;
  o.r += r.r;
  o.w += r.w;
}

export function addTo(map: Map<string, CfSqlRow>, r: Acc): void {
  const rest = map.get(REST) ?? { entry: OTHER, stmt: OTHER, n: 0, r: 0, w: 0 };
  sumInto(rest, r);
  map.set(REST, rest);
}

/** 这一段累计并进当前小时桶: 入口次数, 唤醒, 入口+语句行读写; 老桶按 26 小时清掉, 每桶语句封顶并进其他。 */
export function intoHour(hours: Record<string, CfSqlHour>, rows: CfSqlRow[], hits: Map<string, number>, wakes: number, now: number): Record<string, CfSqlHour> {
  for (const k of Object.keys(hours)) if (Number(k) < now - HOURS_KEEP_MS) delete hours[k];
  if (!rows.length && !hits.size && !wakes) return hours;
  const at = Math.floor(now / HOUR_MS) * HOUR_MS;
  const hour = (hours[at] ??= { at, wakes: 0, rowsRead: 0, rowsWritten: 0, entries: {}, rows: [] });
  hour.wakes += wakes;
  for (const [e, n] of hits) hour.entries[e] = (hour.entries[e] ?? 0) + n;
  const map = new Map(hour.rows.map((r) => [rowKey(r.entry, r.stmt, r.plugin), r]));
  for (const r of rows) {
    hour.rowsRead += r.r;
    hour.rowsWritten += r.w;
    const k = rowKey(r.entry, r.stmt, r.plugin);
    const o = map.get(k);
    if (o) sumInto(o, r);
    else if (map.size < MAX_HOUR_ROWS) map.set(k, { ...r });
    else {
      const min = smallest(map);
      if (min && weight(r) > weight(min[1])) {
        map.delete(min[0]);
        map.set(k, { ...r });
        addTo(map, min[1]);
      } else addTo(map, r);
    }
  }
  hour.rows = [...map.values()].sort((a, b) => b.r - a.r || b.w - a.w);
  return hours;
}
