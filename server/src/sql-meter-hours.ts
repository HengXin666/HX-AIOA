import { type CfActEntry, CF_SQL_LEGACY, CF_SQL_OTHER, type CfSqlHour, type CfSqlRest, type CfSqlRow } from "@hx-aioa/protocol";

// SQL 计量小时桶 (#1342): 最近 26 小时按入口+语句的增量, 跟当天累计一起落同一行 KV, 不新增落库次数。
// 每 3 小时检查点拿它算间隔增量与按速率推算全天, 不用靠两次快照相减。
const HOUR_MS = 3_600_000;
const HOURS_KEEP_MS = 26 * HOUR_MS;
const MAX_HOUR_ROWS = 80;
const OTHER = CF_SQL_OTHER;
export const SEP = "\u0001";
export const REST = `${OTHER}${SEP}${OTHER}`;

// setAlarm 的语句名 (sql-meter 的存储代理记的), CF 每次计 1 行写 (#1406 单列)
export const ALARM_SET = "alarm.set";
// 淘汰按写加权 (#1493): 行写红线 1 万 / 行读红线 50 万
export const WRITE_W = 50;
// 溢出按入口留 (#1493): 每桶最多这么多个具名入口, 满了淘汰最轻的进其他 (#1511); 每入口留最重一条语句, 语句截到 REST_STMT 字
export const MAX_REST = 24;
const REST_STMT = 100;
// "其他" 里按入口记的上限 (#1983): 一小时 80-110 个入口, 掉进其他的 40-80 个, 每个约 60 字节
export const OTHER_BY_MAX = 64;

// 每小时活跃入口封顶, 超了把最轻的并进其他 (#1825; 这一行 KV 每小时多约 1 KB)
const MAX_ACT = 48; // #23241: 24 个时满载小时一成多入口并进"其他", 成了时长最大的一项

type Acc = { n: number; r: number; w: number; ret?: number };

// 行的键: 入口, 语句, 插件 (有才带)
export const rowKey = (entry: string, stmt: string, plugin = "") => (plugin ? `${entry}${SEP}${stmt}${SEP}${plugin}` : `${entry}${SEP}${stmt}`);
export const weight = (r: { r: number; w: number }) => r.r + WRITE_W * r.w;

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

const isLegacy = (r: { entry: string; stmt: string; plugin?: string }) => rowKey(r.entry, r.stmt, r.plugin) === REST;

/** #1496 前的老格式 其他|其他 行读出时改名为遗留 (#1511), 与新的溢出 "其他" 分开; 不改入参, 存的不动。 */
export const legacyRows = <T extends CfSqlRow>(rows: T[]): T[] => rows.map((r) => (isLegacy(r) ? { ...r, entry: CF_SQL_LEGACY } : r));

/** 小时桶读出: 语句行里的老格式行改名, rest 原样。 */
export const legacyHour = (h: CfSqlHour): CfSqlHour => (h.rows.some(isLegacy) ? { ...h, rows: legacyRows(h.rows) } : h);

/** 一份溢出并进另一份: 合计相加, 最重语句取两边重的。 */
function absorb(o: CfSqlRest, x: { n: number; r: number; w: number; stmt: string; plugin?: string; sr: number; sw: number }): void {
  o.n += x.n;
  o.r += x.r;
  o.w += x.w;
  if (weight({ r: x.sr, w: x.sw }) > weight({ r: o.sr, w: o.sw })) {
    o.stmt = x.stmt.slice(0, REST_STMT);
    if (x.plugin) o.plugin = x.plugin;
    else delete o.plugin;
    o.sr = x.sr;
    o.sw = x.sw;
  }
}

const emptyRest = (): CfSqlRest => ({ n: 0, r: 0, w: 0, stmt: "", sr: 0, sw: 0 });

const add3 = (a: readonly number[], b: readonly number[]): number[] => [0, 1, 2].map((i) => (a[i] ?? 0) + (b[i] ?? 0));

/** 并进 "其他" 的入口按名记 [次数, 读, 写] (#1983); 满 OTHER_BY_MAX 个时比最轻的, 更重就顶掉它 (它的数仍在 "其他" 合计里), 否则只进合计。 */
function addBy(o: CfSqlRest, entry: string, x: { n: number; r: number; w: number }, max = OTHER_BY_MAX): void {
  const by = (o.by ??= {});
  const cur = by[entry];
  if (cur) {
    by[entry] = add3(cur, [x.n, x.r, x.w]);
    return;
  }
  const keys = Object.keys(by);
  if (keys.length >= max) {
    const wOf = (k: string) => weight({ r: by[k]?.[1] ?? 0, w: by[k]?.[2] ?? 0 });
    const light = keys.reduce((a, b) => (wOf(b) < wOf(a) ? b : a));
    if (weight(x) <= wOf(light)) return;
    delete by[light];
  }
  by[entry] = [x.n, x.r, x.w];
}

/** 这一行记在 rest 的哪个键下 (#1511): 老格式行进遗留; 新入口在 MAX_REST 个具名入口满了时比最轻的, 更重就把最轻的整份并进其他、自己占位, 否则进其他。 */
function restKey(rest: Record<string, CfSqlRest>, r: CfSqlRow): string {
  if (isLegacy(r)) return CF_SQL_LEGACY;
  if (rest[r.entry] || r.entry === OTHER) return r.entry;
  const named = Object.keys(rest).filter((k) => k !== OTHER && k !== CF_SQL_LEGACY);
  if (named.length < MAX_REST) return r.entry;
  const light = named.reduce((a, b) => (weight(rest[b]!) < weight(rest[a]!) ? b : a));
  if (weight(r) <= weight(rest[light]!)) return OTHER;
  const other = (rest[OTHER] ??= emptyRest());
  absorb(other, rest[light]!);
  addBy(other, light, rest[light]!);
  delete rest[light];
  return r.entry;
}

/**
 * 溢出的一行按入口并进 rest (#1493): 合计累加, 留最重 (按写加权) 的那条语句与它自己的读写。
 * 具名入口满 MAX_REST 个时淘汰最轻的入口进其他 (#1511), 其他里只剩被淘汰的轻入口; 内存里的 "入口|其他" 行一样按入口并, 老格式行记遗留。
 */
export function foldRest(rest: Record<string, CfSqlRest>, r: CfSqlRow): void {
  const k = restKey(rest, r);
  const o = (rest[k] ??= emptyRest());
  absorb(o, { ...r, sr: r.r, sw: r.w });
  if (k === OTHER) addBy(o, r.entry, r);
}

/** 两份 rest 并起来 (#1493, 跨实例合并报表用, 不封顶): key 改入口名 (加 [实例] 前缀), 最重语句取两边重的。 */
export function mergeRest(into: Record<string, CfSqlRest>, from: Record<string, CfSqlRest>, key = (e: string) => e): Record<string, CfSqlRest> {
  for (const [e, x] of Object.entries(from)) {
    const k = key(e);
    const o = into[k];
    if (!o) into[k] = { ...x, ...(x.by ? { by: Object.fromEntries(Object.entries(x.by).map(([e, v]) => [key(e), [...v]])) } : {}) };
    else {
      const heavier = weight({ r: x.sr, w: x.sw }) > weight({ r: o.sr, w: o.sw }) ? x : o;
      const by = o.by || x.by ? { ...o.by } : undefined; // 报表合并不封顶 (#1983)
      for (const [e, v] of Object.entries(x.by ?? {})) {
        const c = by![key(e)];
        by![key(e)] = c ? add3(c, v) : [...v];
      }
      into[k] = { ...heavier, n: o.n + x.n, r: o.r + x.r, w: o.w + x.w, ...(by ? { by } : {}) };
    }
  }
  return into;
}

/** 这一段累计并进当前小时桶: 入口次数, 唤醒, 入口+语句行读写; 老桶按 26 小时清掉, 每桶语句封顶, 溢出按入口并进 rest (#1493)。 */
export function intoHour(hours: Record<string, CfSqlHour>, rows: CfSqlRow[], hits: Map<string, number>, wakes: number, now: number): Record<string, CfSqlHour> {
  for (const k of Object.keys(hours)) if (Number(k) < now - HOURS_KEEP_MS) delete hours[k];
  if (!rows.length && !hits.size && !wakes) return hours;
  const at = Math.floor(now / HOUR_MS) * HOUR_MS;
  const hour = (hours[at] ??= { at, wakes: 0, rowsRead: 0, rowsWritten: 0, entries: {}, rows: [] });
  hour.wakes += wakes;
  for (const r of rows) if (r.stmt === ALARM_SET) hour.alarmW = (hour.alarmW ?? 0) + r.w;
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
        foldRest((hour.rest ??= {}), min[1]);
      } else foldRest((hour.rest ??= {}), r);
    }
  }
  hour.rows = [...map.values()].sort((a, b) => b.r - a.r || b.w - a.w);
  return hours;
}

// 一次入口的区间 (#1406): entry 是跑完时的名字 (relabel 之后), cold 是不是这个实例构造后的第一个入口
export type Span = { entry: string; t0: number; t1: number; cold: boolean };
type Iv = { t0: number; t1: number };

/** 区间并集里落在 floor 之后的长度, 和并完后的最晚结束点。区间可乱序可重叠。 */
export function unionBeyond(ivs: Iv[], floor: number): { ms: number; end: number } {
  let end = floor;
  let ms = 0;
  for (const { t0, t1 } of [...ivs].sort((a, b) => a.t0 - b.t0)) {
    const lo = Math.max(t0, end);
    if (t1 > lo) {
      ms += t1 - lo;
      end = t1;
    }
  }
  return { ms, end };
}

/** 区间按整点切开: 跨小时的入口各小时各算一段, 冷唤醒只记在起点那段。 */
function byHour(spans: Span[]): Map<number, Span[]> {
  const m = new Map<number, Span[]>();
  for (const s of spans) {
    if (!(s.t1 >= s.t0)) continue;
    const first = Math.floor(s.t0 / HOUR_MS) * HOUR_MS;
    for (let at = first; at === first || at < s.t1; at += HOUR_MS) {
      const piece = { entry: s.entry, t0: Math.max(s.t0, at), t1: Math.min(s.t1, at + HOUR_MS), cold: s.cold && at === first };
      (m.get(at) ?? m.set(at, []).get(at)!).push(piece);
    }
  }
  return m;
}

/**
 * 这一批入口区间并进小时桶 (#1406): 每入口活跃毫秒按该入口自己的区间并集, actMs 按全部入口的并集, 都只算超过上次并入结束点 (e / actEnd) 的部分,
 * 所以并发入口分两批并入也不重复算。冷唤醒记在触发它的入口名下。同一行 KV, 不新增落库。
 */
export function intoActive(hours: Record<string, CfSqlHour>, spans: Span[]): Record<string, CfSqlHour> {
  for (const [at, list] of byHour(spans)) {
    const hour = (hours[at] ??= { at, wakes: 0, rowsRead: 0, rowsWritten: 0, entries: {}, rows: [] });
    const all = unionBeyond(list, hour.actEnd ?? 0);
    hour.actMs = (hour.actMs ?? 0) + all.ms;
    hour.actEnd = all.end;
    const act = (hour.act ??= {});
    const per = new Map<string, Span[]>();
    for (const s of list) (per.get(s.entry) ?? per.set(s.entry, []).get(s.entry)!).push(s);
    for (const [e, xs] of per) {
      const o: CfActEntry = (act[e] ??= { ms: 0, c: 0, e: 0 });
      const u = unionBeyond(xs, o.e);
      o.ms += u.ms;
      o.e = u.end;
      const c = xs.filter((x) => x.cold).length;
      o.c += c;
      if (c) hour.cold = (hour.cold ?? 0) + c;
    }
    capAct(act);
  }
  return hours;
}

/** 具名入口超过上限时把最轻的 (按活跃毫秒) 整份并进其他 (#1825): 先到的轻入口不再占位, 后到的重入口有名字。 */
export function capAct(act: Record<string, CfActEntry>, max = MAX_ACT): void {
  const named = Object.keys(act).filter((k) => k !== OTHER);
  if (named.length <= max) return;
  const o: CfActEntry = (act[OTHER] ??= { ms: 0, c: 0, e: 0 });
  for (const k of named.sort((a, b) => act[a]!.ms - act[b]!.ms).slice(0, named.length - max)) {
    const x = act[k]!;
    o.ms += x.ms;
    o.c += x.c;
    o.e = Math.max(o.e, x.e);
    delete act[k];
  }
}
