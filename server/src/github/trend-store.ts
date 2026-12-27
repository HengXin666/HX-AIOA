import { KV_GITHUB_TREND_IDX } from "../constants";
import { hasTable } from "../schema";
import type { Kv } from "./ns";
import { FOOTPRINT_LIMIT, type TrendKind, type TrendRow } from "./trend-fetch";

const DAY_MS = 24 * 3600_000;
const WEEK = 7;
// 往前补多久: 12 周 + 本周 + 余量; 行按最后一次动静留 HORIZON + 7 天
export const TREND_HORIZON_MS = 98 * DAY_MS;
export const TREND_KEEP_MS = TREND_HORIZON_MS + WEEK * DAY_MS;
// 新建仓库与 star 每次整份重拿, 不按时间删
const KEPT: TrendKind[] = ["repo", "star"];
const WEEK_PREFIX = "githubTrendW";
const KEPT_KEY = "githubTrendKept";
const PART_SEP = "_";
// DO KV 单值上限 128 KiB, 留余量; 批量读写一次最多 128 个键
export const TREND_CHUNK_BYTES = 100 * 1024;
const KV_BATCH = 128;
const LEGACY = "gh_trend";

type Row = { k: string; kind: TrendKind; ts: number; body: string };
type Packed = [string, TrendKind, number, string];

// 周一起的周号 (1970-01-01 是周四); weekEnd 是下一周的第一毫秒
const weekOf = (ts: number) => Math.floor((Math.floor(ts / DAY_MS) + 3) / WEEK);
const weekEnd = (w: number) => ((w + 1) * WEEK - 3) * DAY_MS;
const kept = (kind: TrendKind) => KEPT.includes(kind);
const baseOf = (r: Row) => (kept(r.kind) ? KEPT_KEY : `${WEEK_PREFIX}${weekOf(r.ts)}`);
const partOf = (base: string, i: number) => (i ? `${base}${PART_SEP}${i}` : base);
const bytes = (s: string) => new TextEncoder().encode(s).length;

/** 一块的行按 k 排好拼成 JSON 数组, 超过上限就拆成几段。 */
function pack(rows: Row[]): string[] {
  const parts: string[] = [];
  let cur: string[] = [];
  let size = 2;
  for (const r of rows.sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0))) {
    const one = JSON.stringify([r.k, r.kind, r.ts, r.body] satisfies Packed);
    const n = bytes(one) + 1;
    if (cur.length && size + n > TREND_CHUNK_BYTES) {
      parts.push(`[${cur.join(",")}]`);
      cur = [];
      size = 2;
    }
    cur.push(one);
    size += n;
  }
  if (cur.length) parts.push(`[${cur.join(",")}]`);
  return parts;
}

/**
 * 走势存成按周分块的 KV 快照: 一个目录键列出全部块, 每个 ISO 周一块 (行按当前 ts 归周), 新建仓库 / star 一块。
 * 唤醒后一次读目录加全部块 (十几行), 之后整个 DO 生命周期都在内存里; 只写内容变了的块, 整周过期才删。
 * 旧表 gh_trend 第一次读到时搬进快照并删表, 之后不再建。
 */
export class TrendStore {
  private loading: Promise<Map<string, Row>> | null = null;
  // 已落库的块: 键 → 存进去的字符串; idx 为 null 表示目录键不在库里
  private readonly stored = new Map<string, string>();
  private idx: string | null = null;

  // sfx: 账号后缀 (#200, 主人为空), 只用来找旧表; kv 已按账号加了后缀
  constructor(
    private readonly kv: Kv,
    private readonly sql: SqlStorage,
    private readonly sfx = "",
  ) {}

  private load(): Promise<Map<string, Row>> {
    return (this.loading ??= this.read().catch((e: unknown) => {
      this.loading = null;
      throw e;
    }));
  }

  private async read(): Promise<Map<string, Row>> {
    const rows = new Map<string, Row>();
    const keys = await this.kv.get<string[]>(KV_GITHUB_TREND_IDX);
    if (!keys) return this.migrate(rows);
    this.idx = JSON.stringify(keys);
    for (let i = 0; i < keys.length; i += KV_BATCH) {
      for (const [key, v] of await this.kv.get<string>(keys.slice(i, i + KV_BATCH))) {
        this.stored.set(key, v);
        for (const [k, kind, ts, body] of JSON.parse(v) as Packed[]) rows.set(k, { k, kind, ts, body });
      }
    }
    return rows;
  }

  /** 没有快照: 有旧表就整表读一次写成快照再删表; 都没有就是空的 (第一次写时才建目录)。 */
  private async migrate(rows: Map<string, Row>): Promise<Map<string, Row>> {
    const t = LEGACY + this.sfx;
    if (!hasTable(this.sql, t)) return rows;
    for (const r of this.sql.exec<Row>(`SELECT k, kind, ts, body FROM ${t}`).toArray()) rows.set(r.k, { k: r.k, kind: r.kind, ts: r.ts, body: r.body });
    await this.flush(rows, new Set([...rows.values()].map(baseOf)), true);
    this.sql.exec(`DROP TABLE IF EXISTS ${t}`);
    return rows;
  }

  /** 重算 bases 这些块, 只写内容变了的段, 删掉不再用的段, 目录变了才写目录; 返回写入加删除的 KV 行数。 */
  private async flush(rows: Map<string, Row>, bases: Set<string>, idx = false): Promise<number> {
    if (!bases.size && !idx) return 0;
    const groups = new Map<string, Row[]>([...bases].map((b) => [b, []]));
    for (const r of rows.values()) groups.get(baseOf(r))?.push(r);
    const puts: Record<string, string> = {};
    const dels: string[] = [];
    for (const [base, list] of groups) {
      const parts = pack(list);
      parts.forEach((v, i) => {
        const key = partOf(base, i);
        if (this.stored.get(key) !== v) puts[key] = v;
      });
      for (const key of this.stored.keys()) {
        const i = key === base ? 0 : key.startsWith(base + PART_SEP) ? Number(key.slice(base.length + 1)) : -1;
        if (i >= parts.length) dels.push(key);
      }
    }
    const gone = new Set(dels);
    const list = [...new Set([...this.stored.keys(), ...Object.keys(puts)])].filter((k) => !gone.has(k)).sort();
    const keys = JSON.stringify(list);
    const entries: [string, unknown][] = Object.entries(puts);
    if (keys !== this.idx) entries.push([KV_GITHUB_TREND_IDX, list]);
    for (let i = 0; i < entries.length; i += KV_BATCH) await this.kv.put(Object.fromEntries(entries.slice(i, i + KV_BATCH)));
    for (let i = 0; i < dels.length; i += KV_BATCH) await this.kv.delete(dels.slice(i, i + KV_BATCH));
    // 落库成功才记账: 写到一半失败时下次会重写这些块
    for (const key of dels) this.stored.delete(key);
    for (const [key, v] of Object.entries(puts)) this.stored.set(key, v);
    this.idx = keys;
    return entries.length + dels.length;
  }

  /**
   * 按 k 去重, 内容没变不写; full 时删掉这次没出现的新建仓库 / star (给的是种类列表时只删这几种, #2074 没拿到的部分不删); 返回写入的 KV 行数。
   * 超出保留期的行 (新建仓库 / star 除外) 不写 (#145); 过期整周一起删, 不为切掉最老一周的几行每轮重写一块。
   */
  async put(rows: TrendRow[], full: boolean | readonly TrendKind[], now: number): Promise<number> {
    const all = await this.load();
    const cut = now - TREND_KEEP_MS;
    const dirty = new Set<string>();
    for (const r of rows) {
      if (r.ts < cut && !kept(r.kind)) continue;
      const body = JSON.stringify(r.body);
      const o = all.get(r.k);
      if (o && o.body === body && o.ts === r.ts) continue;
      const n: Row = { k: r.k, kind: o?.kind ?? r.kind, ts: r.ts, body };
      if (o) dirty.add(baseOf(o));
      all.set(r.k, n);
      dirty.add(baseOf(n));
    }
    const whole = full === true ? KEPT : full || [];
    if (whole.length) {
      const keep = new Set(rows.filter((r) => kept(r.kind)).map((r) => `${r.kind}\u0001${r.k}`));
      for (const r of all.values()) if (whole.includes(r.kind) && !keep.has(`${r.kind}\u0001${r.k}`)) (all.delete(r.k), dirty.add(KEPT_KEY));
    }
    for (const r of all.values()) if (!kept(r.kind) && weekEnd(weekOf(r.ts)) <= cut) (all.delete(r.k), dirty.add(baseOf(r)));
    return this.flush(all, dirty).catch((e: unknown) => {
      // 内存已改但没落库: 丢掉缓存, 下次从库里重读再比
      this.loading = null;
      this.stored.clear();
      this.idx = null;
      throw e;
    });
  }

  private parse(rows: Row[]): TrendRow[] {
    return rows.map((r) => ({ k: r.k, kind: r.kind, ts: r.ts, body: JSON.parse(r.body) }));
  }

  async since(ts: number): Promise<TrendRow[]> {
    return this.parse([...(await this.load()).values()].filter((r) => r.ts >= ts));
  }

  async footprints(kind: "repo" | "star"): Promise<TrendRow[]> {
    const list = [...(await this.load()).values()].filter((r) => r.kind === kind);
    return this.parse(list.sort((a, b) => b.ts - a.ts || (a.k < b.k ? -1 : 1)).slice(0, FOOTPRINT_LIMIT));
  }

  /** 删掉全部快照键 (还在的旧表一起删); 返回删掉的 KV 行数 (没有快照时为 0)。 */
  async clear(): Promise<number> {
    const listed = await this.kv.get<string[]>(KV_GITHUB_TREND_IDX);
    const list = [...new Set([...(listed ?? []), ...this.stored.keys(), ...(listed ? [KV_GITHUB_TREND_IDX] : [])])];
    for (let i = 0; i < list.length; i += KV_BATCH) await this.kv.delete(list.slice(i, i + KV_BATCH));
    const t = LEGACY + this.sfx;
    if (hasTable(this.sql, t)) this.sql.exec(`DROP TABLE IF EXISTS ${t}`);
    this.stored.clear();
    this.idx = null;
    this.loading = Promise.resolve(new Map());
    return list.length;
  }
}
