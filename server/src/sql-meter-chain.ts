import { CF_CHAIN_GAP_EDGES, CF_CHAIN_TAIL_MS, CF_SQL_OTHER, cfChainClassOf, type CfSqlHour } from "@hx-aioa/protocol";
// 链式空档 (#1800): 实测账单把入口之间不到休眠门槛 (约 10 秒) 的空档都计了, 每个入口等于买下 "区间 + 10 秒";
// 按这个模型算每小时的覆盖 (模型账单), 实例内空档长度分布, 和每类入口的边际可省 (只被它覆盖的时间 = 去掉它这一类能省的墙钟)。
// 只在内存按实例攒区间, 最多每分钟重算一次, 把与上次的差并进小时桶; 不发请求, 不加行读写。

const HOUR_MS = 3_600_000;
const RECALC_MS = 60_000;
const MAX_SPANS = 8_000;
const MAX_SOLO = 48;

type Span = { entry: string; t0: number; t1: number };
type Calc = { modelMs: number; gaps: number[]; solo: Map<string, number>; soloCls: Map<string, number>; restMs: number; batch: Map<string, number>; sets: Map<string, number> };

// 成批可省 (#23241): 单类入口独占最多十几秒/时, 要摆 "整批移出主 Hub" 的账, 按来源把入口归成几批再算独占;
// 某批的独占 = 整批移走后主 Hub 少醒的墙钟 (其余批次不变时)。顺序即优先级, 先命中先归。
const BATCHES: [string, RegExp][] = [
  ["hxoad", /接口 hxoad|Go-http-client|\/hxoa\//],
  ["hook-node", /cloud-agent\/hook\/.*接口 node/],
  ["ws", /^ws /],
  ["alarm", /^(\[[^\]]*\] )?alarm\b/],
  ["rpc", /^rpc /],
  ["cli", /· cli\b/],
  ["app", /安卓|· web\b|· ios\b|^(GET|POST|PUT|PATCH|DELETE) \/api\/v1\/(stream|chats|messages|auth)\b/],
];
export const BATCH_OTHER = "other";
export function batchOf(entry: string): string {
  return BATCHES.find(([, re]) => re.test(entry))?.[0] ?? BATCH_OTHER;
}
/** 按批的独占覆盖: 入口换成所属批次再扫一遍链式覆盖。 */
export function batchSoloOf(spans: Span[], tail = CF_CHAIN_TAIL_MS): Map<string, number> {
  return sweep(spans, tail, (s) => batchOf(s.entry)).solo;
}

/** 叠着醒的组合 (#23241 下一刀): 每段模型醒时恰好由哪几批同时撑着, 批名排序后用 + 连作键。 */
export function batchSetsOf(raw: Span[], tail = CF_CHAIN_TAIL_MS): Map<string, number> {
  const sets = new Map<string, number>();
  const pts = raw.flatMap((s) => [{ t: s.t0, d: 1, e: batchOf(s.entry) }, { t: s.t1 + tail, d: -1, e: batchOf(s.entry) }]).sort((a, b) => a.t - b.t || a.d - b.d);
  const live = new Map<string, number>();
  let last = 0;
  for (const p of pts) {
    if (live.size && p.t > last) {
      const k = [...live.keys()].sort().join("+");
      sets.set(k, (sets.get(k) ?? 0) + (p.t - last));
    }
    last = p.t;
    const n = (live.get(p.e) ?? 0) + p.d;
    if (n > 0) live.set(p.e, n);
    else live.delete(p.e);
  }
  return sets;
}

/** 扫一遍: 区间加尾巴后的并集毫秒, 与按 key 独占的覆盖毫秒 (同一 key 的区间重叠算同一个)。 */
function sweep(raw: Span[], tail: number, key: (s: Span) => string): { modelMs: number; solo: Map<string, number> } {
  const solo = new Map<string, number>();
  const pts = raw.flatMap((s) => [{ t: s.t0, d: 1, e: key(s) }, { t: s.t1 + tail, d: -1, e: key(s) }]).sort((a, b) => a.t - b.t || a.d - b.d);
  const live = new Map<string, number>();
  let modelMs = 0;
  let last = 0;
  for (const p of pts) {
    if (live.size) {
      modelMs += p.t - last;
      if (live.size === 1) {
        const [only] = live.keys();
        solo.set(only!, (solo.get(only!) ?? 0) + (p.t - last));
      }
    }
    last = p.t;
    const n = (live.get(p.e) ?? 0) + p.d;
    if (n > 0) live.set(p.e, n);
    else live.delete(p.e);
  }
  return { modelMs, solo };
}

/** 一批区间的覆盖: 模型秒 (区间各加尾巴后的并集), 空档分桶 (原区间并集之间的空档), 每类入口独占的覆盖毫秒;
 * 成批移出账 (#23241): 四类 (cfChainClassOf) 各自合起来的独撑毫秒, 与去掉四类后剩下入口的模型毫秒 (移出后预计醒时)。 */
export function chainOf(spans: Span[], tail = CF_CHAIN_TAIL_MS): Calc {
  const gaps = new Array<number>(CF_CHAIN_GAP_EDGES.length + 1).fill(0);
  const raw = [...spans].sort((a, b) => a.t0 - b.t0);
  let end = -Infinity;
  for (const s of raw) {
    if (end > -Infinity && s.t0 > end) {
      const gap = s.t0 - end;
      gaps[CF_CHAIN_GAP_EDGES.filter((e) => gap >= e).length]! += 1;
    }
    end = Math.max(end, s.t1);
  }
  const { modelMs, solo } = sweep(raw, tail, (s) => s.entry);
  // 类外入口各自一个键 (前缀 \u0000 不与类名撞), 只取四类的独撑
  const byCls = sweep(raw, tail, (s) => cfChainClassOf(s.entry) ?? `\u0000${s.entry}`).solo;
  const soloCls = new Map([...byCls].filter(([k]) => !k.startsWith("\u0000")));
  const restMs = sweep(raw.filter((s) => !cfChainClassOf(s.entry)), tail, () => "").modelMs;
  return { modelMs, gaps, solo, soloCls, restMs, batch: batchSoloOf(raw, tail), sets: batchSetsOf(raw, tail) };
}

/** 两份小时桶的链式字段相加 (各实例各算, 覆盖不重叠): chainMs, gaps, solo, 四类独撑 soloCls 与剩余醒时 restMs, 按批独占 batch 与叠着醒的组合 batchSets (#23241)。 */
export function addChain(o: CfSqlHour, h: CfSqlHour): void {
  if (h.chainMs !== undefined) o.chainMs = (o.chainMs ?? 0) + h.chainMs;
  if (h.gaps) o.gaps = h.gaps.map((n, i) => n + (o.gaps?.[i] ?? 0));
  for (const [k, n] of Object.entries(h.solo ?? {})) (o.solo ??= {})[k] = (o.solo[k] ?? 0) + n;
  if (h.restMs !== undefined) o.restMs = (o.restMs ?? 0) + h.restMs;
  for (const [k, n] of Object.entries(h.soloCls ?? {})) (o.soloCls ??= {})[k] = (o.soloCls[k] ?? 0) + n;
  for (const [k, n] of Object.entries(h.batch ?? {})) (o.batch ??= {})[k] = (o.batch[k] ?? 0) + n;
  for (const [k, n] of Object.entries(h.batchSets ?? {})) (o.batchSets ??= {})[k] = (o.batchSets[k] ?? 0) + n;
}

/** 一个实例按小时攒入口区间; into 把这次与上次算的差并进小时桶 (跨实例相加, 实例之间隔着休眠, 覆盖不重叠)。 */
export class ChainTally {
  private readonly spans = new Map<number, Span[]>();
  private readonly given = new Map<number, Calc>();
  private calcAt = 0;

  add(entry: string, t0: number, t1: number): void {
    if (!(t1 >= t0)) return;
    const h = Math.floor(t0 / HOUR_MS) * HOUR_MS;
    const list = this.spans.get(h) ?? this.spans.set(h, []).get(h)!;
    if (list.length < MAX_SPANS) list.push({ entry, t0, t1 });
  }

  into(hours: Record<string, CfSqlHour>, now: number): void {
    const cur = Math.floor(now / HOUR_MS) * HOUR_MS;
    const stale = [...this.spans.keys()].some((h) => h < cur);
    if (!stale && now - this.calcAt < RECALC_MS) return;
    this.calcAt = now;
    for (const [h, list] of this.spans) {
      const c = chainOf(list);
      const was = this.given.get(h) ?? { modelMs: 0, gaps: c.gaps.map(() => 0), solo: new Map<string, number>(), soloCls: new Map<string, number>(), restMs: 0, batch: new Map<string, number>(), sets: new Map<string, number>() };
      const hour = (hours[h] ??= { at: h, wakes: 0, rowsRead: 0, rowsWritten: 0, entries: {}, rows: [] });
      hour.chainMs = (hour.chainMs ?? 0) + c.modelMs - was.modelMs;
      const g = (hour.gaps ??= c.gaps.map(() => 0));
      c.gaps.forEach((n, i) => (g[i] = (g[i] ?? 0) + n - (was.gaps[i] ?? 0)));
      hour.restMs = (hour.restMs ?? 0) + c.restMs - was.restMs;
      const cls = (hour.soloCls ??= {});
      for (const k of new Set([...c.soloCls.keys(), ...was.soloCls.keys()])) {
        const d = (c.soloCls.get(k) ?? 0) - (was.soloCls.get(k) ?? 0);
        if (d) cls[k] = (cls[k] ?? 0) + d;
      }
      const solo = (hour.solo ??= {});
      for (const e0 of new Set([...c.solo.keys(), ...was.solo.keys()])) {
        const d = (c.solo.get(e0) ?? 0) - (was.solo.get(e0) ?? 0);
        if (!d) continue;
        const e = solo[e0] !== undefined || Object.keys(solo).length < MAX_SOLO ? e0 : CF_SQL_OTHER;
        solo[e] = (solo[e] ?? 0) + d;
      }
      for (const [key, cur, old] of [["batch", c.batch, was.batch], ["batchSets", c.sets, was.sets]] as const) {
        const o = (hour[key] ??= {});
        for (const b of new Set([...cur.keys(), ...old.keys()])) {
          const d = (cur.get(b) ?? 0) - (old.get(b) ?? 0);
          if (d) o[b] = (o[b] ?? 0) + d;
        }
      }
      if (h < cur) {
        this.spans.delete(h);
        this.given.delete(h);
      } else this.given.set(h, c);
    }
  }
}
