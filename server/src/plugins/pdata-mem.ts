import { MAX_PDATA_PAGE, MAX_PDATA_ROWS, type PDataItem, type PDataList } from "@hx-aioa/protocol";
import { atOf, toItem, type PDataAt, type PDataDue, type PDataEngine, type PutResult, type Row } from "./pdata-types";

type MRow = Row & { coll: string };
// floor 是清除时记下的 rev 下限, gc 是回收与清除记下的线, last 是写过的最大 rev; 行数就是 rows.size (含墓碑)
type Grp = { acct: string; plugin: string; rows: Map<string, MRow>; floor: number; gc: number; last: number };
type AtRow = PDataDue & { coll: string };
/** 落库的一行与一组计数, 装入与快照同一形状。 */
export type StoredRow = Row & { acct: string; plugin: string; coll: string };
export type StoredSeq = { acct: string; plugin: string; rev: number; n: number; gc: number };
/** 内存里每次改动对应的持久化操作, 由 D1 层翻成语句排队。 */
export type MemOp =
  | { t: "row"; acct: string; plugin: string; coll: string; row: Row }
  | { t: "del"; acct: string; plugin: string; coll: string; id: string }
  | { t: "seq"; seq: StoredSeq }
  | { t: "purge"; acct: string; plugin: string }
  | { t: "drop"; acct: string };

const SEP = "\u0000";
const rk = (coll: string, id: string) => `${coll}${SEP}${id}`;
const gk = (acct: string, plugin: string) => `${acct}${SEP}${plugin}`;
const top = (g: Grp) => Math.max(g.floor, g.gc, g.last);
const FULL = `每个插件最多 ${MAX_PDATA_ROWS} 行数据 (含已删除的墓碑)`;
const DOWN = "插件数据正在装入或存储暂不可用, 请稍后重试";
const SURROGATE_LO = 0xd800;
const SURROGATE_HI = 0xdfff;
const BMP_HIGH = 0xe000;

const isSur = (c: number) => c >= SURROGATE_LO && c <= SURROGATE_HI;
/** 按 UTF-8 字节序比 (同 SQLite 的 TEXT 默认排序): UTF-16 只在代理对与 U+E000 以上的字符之间顺序不同。 */
export function cmpBin(a: string, b: string): number {
  if (a === b) return 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a.charCodeAt(i);
    const y = b.charCodeAt(i);
    if (x === y) continue;
    if (isSur(x) && y >= BMP_HIGH) return 1;
    if (isSur(y) && x >= BMP_HIGH) return -1;
    return x - y;
  }
  return a.length - b.length;
}

// json_extract(body, '$.a.b') IS NOT NULL
function hasField(body: string | null, path: string): boolean {
  let v: unknown = JSON.parse(body ?? "null");
  for (const k of path.split(".")) {
    if (typeof v !== "object" || v === null || !Object.hasOwn(v, k)) return false;
    v = (v as Record<string, unknown>)[k];
  }
  return v !== null && v !== undefined;
}

/**
 * 插件数据的内存引擎 (#1438): 声明了存 D1 的插件, 全部行在 Hub DO 内存里, 读同步返回; 语义与 SqlEngine 逐条一致
 * (ver 乐观锁, rev 递增, 墓碑, 满了回收最早的墓碑, 回收线与清除下限, 前缀读, 到点索引)。每次改动经 emit 交给 D1 层排队落库。
 * 没装入 (live 为假) 时读都是空, 写都报错, 不让还没装入的数据被覆盖。
 */
export class MemEngine implements PDataEngine {
  private groups = new Map<string, Grp>();
  private ats = new Map<string, Map<string, AtRow>>();
  live = false;

  constructor(
    private readonly specs: Record<string, PDataAt>,
    private readonly emit: (op: MemOp) => void,
  ) {}

  /** 整份换成落库的状态 (装入或快照), 到点索引按规则重算。 */
  load(rows: StoredRow[], seq: StoredSeq[]): void {
    this.groups = new Map();
    this.ats = new Map();
    for (const s of seq) Object.assign(this.grp(s.acct, s.plugin), { floor: s.rev, gc: s.gc });
    for (const r of rows) {
      const g = this.grp(r.acct, r.plugin);
      const row: MRow = { coll: r.coll, id: r.id, ver: r.ver, rev: r.rev, updated: r.updated, deleted: r.deleted ? 1 : 0, body: r.body };
      g.rows.set(rk(r.coll, r.id), row);
      g.last = Math.max(g.last, r.rev);
      if (!row.deleted) this.keyAt(r.acct, r.plugin, r.coll, toItem(row));
    }
    this.live = true;
  }

  /** 当前整份状态, 与 load 的入参同形 (写边缘快照用)。 */
  snapshot(): { rows: StoredRow[]; seq: StoredSeq[] } {
    const rows: StoredRow[] = [];
    const seq: StoredSeq[] = [];
    for (const g of this.groups.values()) {
      for (const r of g.rows.values()) rows.push({ acct: g.acct, plugin: g.plugin, coll: r.coll, id: r.id, ver: r.ver, rev: r.rev, updated: r.updated, deleted: r.deleted, body: r.body });
      if (g.floor || g.gc) seq.push({ acct: g.acct, plugin: g.plugin, rev: g.floor, n: g.rows.size, gc: g.gc });
    }
    return { rows, seq };
  }

  private grp(acct: string, plugin: string): Grp {
    const k = gk(acct, plugin);
    let g = this.groups.get(k);
    if (!g) this.groups.set(k, (g = { acct, plugin, rows: new Map(), floor: 0, gc: 0, last: 0 }));
    return g;
  }

  private cur(acct: string, plugin: string, coll: string, id: string): MRow | undefined {
    return this.groups.get(gk(acct, plugin))?.rows.get(rk(coll, id));
  }

  private seqOp(g: Grp): MemOp {
    return { t: "seq", seq: { acct: g.acct, plugin: g.plugin, rev: g.floor, n: g.rows.size, gc: g.gc } };
  }

  private keyAt(acct: string, plugin: string, coll: string, item: PDataItem): void {
    const spec = this.specs[plugin];
    if (!spec) return;
    const at = atOf(spec, coll, item);
    let idx = this.ats.get(plugin);
    if (!idx) this.ats.set(plugin, (idx = new Map()));
    const k = `${acct}${SEP}${rk(coll, item.id)}`;
    if (at === null) idx.delete(k);
    else idx.set(k, { acct, id: item.id, at, coll });
  }

  private write(g: Grp, row: MRow): PDataItem {
    g.rows.set(rk(row.coll, row.id), row);
    g.last = Math.max(g.last, row.rev);
    const item = toItem(row);
    this.keyAt(g.acct, g.plugin, row.coll, item);
    const { coll, ...rest } = row;
    this.emit({ t: "row", acct: g.acct, plugin: g.plugin, coll, row: rest });
    return item;
  }

  // 配额满时回收最早的一条墓碑腾位置; 没有墓碑可收才算满
  private recycle(g: Grp): boolean {
    let t: MRow | undefined;
    for (const r of g.rows.values()) if (r.deleted && (!t || r.rev < t.rev)) t = r;
    if (!t) return false;
    g.rows.delete(rk(t.coll, t.id));
    g.gc = Math.max(g.gc, t.rev);
    this.emit({ t: "del", acct: g.acct, plugin: g.plugin, coll: t.coll, id: t.id });
    this.emit(this.seqOp(g));
    return true;
  }

  rev(acct: string, plugin: string): number {
    const g = this.groups.get(gk(acct, plugin));
    return g ? top(g) : 0;
  }

  list(acct: string, plugin: string, coll: string, since = 0, limit = MAX_PDATA_PAGE): PDataList {
    const n = Math.max(1, Math.min(limit, MAX_PDATA_PAGE));
    const g = this.groups.get(gk(acct, plugin));
    const reset = since > 0 && since < (g?.gc ?? 0);
    if (reset) since = 0;
    const rows = [...(g?.rows.values() ?? [])].filter((r) => r.coll === coll && r.rev > since).sort((a, b) => a.rev - b.rev);
    const items = rows.slice(0, n).map(toItem);
    return { items, rev: items.length ? items[items.length - 1]!.rev : since, more: rows.length > n, ...(reset ? { reset: true as const } : {}) };
  }

  get(acct: string, plugin: string, coll: string, id: string): PDataItem | null {
    const r = this.cur(acct, plugin, coll, id);
    return r ? toItem(r) : null;
  }

  put(acct: string, plugin: string, coll: string, id: string, ver: number, body: unknown, now = Date.now()): PutResult {
    if (!this.live) return { error: DOWN };
    const cur = this.cur(acct, plugin, coll, id);
    if ((cur?.ver ?? 0) !== ver) return { conflict: cur ? toItem(cur) : null };
    const text = JSON.stringify(body);
    if (cur && !cur.deleted && cur.body === text) return { ok: toItem(cur) };
    const g = this.grp(acct, plugin);
    if (!cur && g.rows.size >= MAX_PDATA_ROWS && !this.recycle(g)) return { error: FULL };
    return { ok: this.write(g, { coll, id, ver: ver + 1, rev: top(g) + 1, updated: now, deleted: 0, body: text }) };
  }

  remove(acct: string, plugin: string, coll: string, id: string, ver: number, now = Date.now()): PutResult {
    if (!this.live) return { error: DOWN };
    const cur = this.cur(acct, plugin, coll, id);
    if (!cur || cur.ver !== ver) return { conflict: cur ? toItem(cur) : null };
    if (cur.deleted) return { ok: toItem(cur) };
    const g = this.grp(acct, plugin);
    return { ok: this.write(g, { coll, id, ver: ver + 1, rev: top(g) + 1, updated: now, deleted: 1, body: null }) };
  }

  withPrefix(acct: string, plugin: string, coll: string, prefix: string): PDataItem[] {
    const end = `${prefix}\uffff`;
    const g = this.groups.get(gk(acct, plugin));
    const rows = [...(g?.rows.values() ?? [])].filter((r) => r.coll === coll && !r.deleted && cmpBin(r.id, prefix) >= 0 && cmpBin(r.id, end) < 0);
    return rows.sort((a, b) => cmpBin(a.id, b.id)).map(toItem);
  }

  due(plugin: string, coll: string, after: number, until: number, limit: number, offset = 0): PDataDue[] {
    const hits = [...(this.ats.get(plugin)?.values() ?? [])].filter((d) => d.coll === coll && d.at > after && d.at <= until);
    hits.sort((a, b) => a.at - b.at || cmpBin(a.acct, b.acct) || cmpBin(a.id, b.id));
    return hits.slice(offset, offset + limit).map(({ acct, id, at }) => ({ acct, id, at }));
  }

  allWith(plugin: string, coll: string, fields: string[]): { acct: string; item: PDataItem }[] {
    const out: { acct: string; item: PDataItem }[] = [];
    for (const g of this.groups.values()) {
      if (g.plugin !== plugin) continue;
      for (const r of g.rows.values()) if (r.coll === coll && !r.deleted && fields.every((f) => hasField(r.body, f))) out.push({ acct: g.acct, item: toItem(r) });
    }
    return out;
  }

  importRow(acct: string, plugin: string, coll: string, id: string, body: unknown, updated: number): boolean {
    if (!this.live || this.cur(acct, plugin, coll, id)) return false;
    const g = this.grp(acct, plugin);
    this.write(g, { coll, id, ver: 1, rev: top(g) + 1, updated, deleted: 0, body: JSON.stringify(body) });
    return true;
  }

  purge(acct: string, plugin: string): number {
    if (!this.live) return 0;
    const g = this.grp(acct, plugin);
    const t = top(g);
    const n = g.rows.size;
    g.rows.clear();
    Object.assign(g, { floor: t, gc: t + 1, last: 0 });
    for (const k of [...(this.ats.get(plugin)?.keys() ?? [])]) if (k.startsWith(`${acct}${SEP}`)) this.ats.get(plugin)!.delete(k);
    this.emit({ t: "purge", acct, plugin });
    this.emit(this.seqOp(g));
    return n;
  }

  dropAccount(acct: string): number {
    let n = 0;
    for (const [k, g] of this.groups) {
      if (g.acct !== acct) continue;
      n += g.rows.size;
      this.groups.delete(k);
    }
    for (const idx of this.ats.values()) for (const k of [...idx.keys()]) if (k.startsWith(`${acct}${SEP}`)) idx.delete(k);
    if (this.live) this.emit({ t: "drop", acct });
    return n;
  }

  /** 实例删了: 内存清空 (D1 那份由调用方删)。 */
  clear(): void {
    this.groups = new Map();
    this.ats = new Map();
  }
}
