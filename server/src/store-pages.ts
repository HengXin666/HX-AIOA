import type { Envelope } from "@hx-aioa/protocol";

// 每群群流与每议题最新一页 (#1741) 跨冷唤醒保留 (#1964, 同回复段 store-reply-edge.ts / 搜索段 store-runs.ts): 每页一键存边缘缓存 (不占 DO 行读写),
// 冷实例读这页前接上; 接上的页记作 stale, 读时只补读页尾之后新来的那截 (增量)。页在内存时内存为准, 改过就排队回存;
// 不在内存时原地改 / 按旧号插经队列改边缘那份, 删行 (覆盖写) 丢那一页; 清群, 清墓碑换代号作废全部。
export type PagesEdge = {
  gen(): Promise<string | null>;
  setGen(gen: string): Promise<void>;
  get(key: string): Promise<PageEdgeSnap | null>;
  put(key: string, snap: PageEdgeSnap): Promise<void>;
  drop(key: string): Promise<void>;
};
export type PageEdgeSnap = { v: number; gen: string; page: PageSnap };
/** 读库: 这页 (g:群 只要群流 / t:议题) seq 在 after 之后最新的 n 行, 升序。 */
export type PageMore = (key: string, after: number, n: number) => Envelope[];

/**
 * 每群群流与每个议题最新一页的内存记忆 (#1741): 全局尾巴盖不住的群, 读副本作废后回落每次按页读库; 读库取到的最新一页 (按 seq 倒序 n 条, 不足 n 条就是全部) 记住,
 * 新入库的行 (seq 一定最大) 追加到所在那页尾; 覆盖删旧行, 原地改, 按预留号插旧位置只作废那一页, 清群与清墓碑全丢。答的与读库逐条相同, 给拷贝。
 */
// 内存上限: 页数与总行数 (约全局尾巴的几倍), 超了整份清掉重记
const PAGES_MAX = 256;
const PAGE_ROWS_MAX = 2000;
// stale (#1964): 冷实例从边缘接上的页, 页尾之后新来的行没喂进来, 读时先补读那截, 补上之前不收新行
type Page = { rows: Envelope[]; n: number; all: boolean; stale?: boolean };
export type PageSnap = Page;
type At = { grp: string | null; topic?: number | null | undefined };
const pageKeys = (e: At): string[] => (e.topic != null ? [`t:${e.topic}`] : e.grp !== null ? [`g:${e.grp}`] : []);
export const pageRoom = (grp: string): string => `g:${grp}`;
export const pageTopic = (topic: number): string => `t:${topic}`;
const topOf = (p: Page): number => p.rows.at(-1)?.seq ?? 0;

export class PageMemo {
  private readonly m = new Map<string, Page>();
  private rows = 0;
  onChange: ((key: string) => void) | null = null; // 页变了 (装满, 原地改, 插行, 补读), 边缘那份跟着改 (#1964); 新行追加不算, 边缘那份读时补

  /** 记住的页里 before 之前最新的 limit 条 (升序); 不够且不是全部返回 null。 */
  before(key: string, before: number, limit: number): Envelope[] | null {
    const p = this.m.get(key);
    if (!p || limit <= 0 || p.stale) return null;
    const out = p.rows.filter((e) => e.seq < before);
    return out.length < limit && !p.all ? null : out.slice(-limit).map((e) => structuredClone(e));
  }

  /** 先答记住的 (stale 的先补读页尾之后的, #1964); 答不了读库 (load, 升序), 读的是最新一页 (before 为最大) 就记住。 */
  read(key: string, before: number, limit: number, load: () => Envelope[], more?: (after: number, n: number) => Envelope[]): Envelope[] {
    const p = this.m.get(key);
    if (p?.stale && more) this.catchUp(key, p, more(topOf(p), p.n));
    const hit = this.before(key, before, limit);
    if (hit) return hit;
    const rows = load();
    if (before === Number.MAX_SAFE_INTEGER) this.fill(key, rows, limit);
    return rows;
  }

  private catchUp(key: string, p: Page, got: readonly Envelope[]): void {
    this.rows -= p.rows.length;
    p.rows.push(...got.map((e) => structuredClone(e)));
    if (p.rows.length > p.n) (p.rows.splice(0, p.rows.length - p.n), (p.all = false));
    this.rows += p.rows.length;
    delete p.stale;
    this.onChange?.(key);
  }

  private fill(key: string, rows: readonly Envelope[], n: number): void {
    this.remove(key);
    if (this.m.size >= PAGES_MAX || this.rows + rows.length > PAGE_ROWS_MAX) this.clear();
    this.m.set(key, { rows: rows.map((e) => structuredClone(e)), n, all: rows.length < n });
    this.rows += rows.length;
    this.onChange?.(key);
  }

  /** 入库一行 (row 是读库会读出的那一版): 覆盖掉的旧行所在页作废, 新行追加到所在页尾 (stale 的页不收, 读时补)。 */
  put(row: Envelope, grp: string | null, old?: At): void {
    if (old) this.drop(old);
    for (const k of pageKeys({ grp, topic: row.topic })) {
      const p = this.m.get(k);
      if (!p || p.stale) continue;
      p.rows.push(structuredClone(row));
      if (p.rows.length > p.n) (p.rows.shift(), (p.all = false));
      else if (++this.rows > PAGE_ROWS_MAX) this.clear();
    }
  }

  /** 原地改了一行 (#1964): 页里有就换成新版, 不在页的范围里不动, 该在却没有就作废那页。 */
  patch(row: Envelope, grp: string | null): void {
    this.edit(grp, row.topic, (p) => PageMemo.patchSnap(p, row));
  }

  /** 按旧号插了一行 (#1964): 落在页的范围里按号插进去, 超出 n 条挤掉最旧的。 */
  insert(row: Envelope, grp: string | null): void {
    this.edit(grp, row.topic, (p) => PageMemo.insertSnap(p, row));
  }

  /** 改一页: true 改了, null 没碰到, false 该作废。 */
  static patchSnap(p: Page, row: Envelope): boolean | null {
    const i = p.rows.findIndex((e) => e.seq === row.seq);
    if (i >= 0) return (p.rows[i] = structuredClone(row)), true;
    if (p.stale && row.seq > topOf(p)) return null;
    return p.all || row.seq > (p.rows[0]?.seq ?? 0) ? false : null;
  }

  static insertSnap(p: Page, row: Envelope): boolean | null {
    if (p.stale && row.seq > topOf(p)) return null;
    if (!p.all && row.seq < (p.rows[0]?.seq ?? Number.MAX_SAFE_INTEGER)) return null;
    let i = p.rows.length;
    while (i > 0 && p.rows[i - 1]!.seq > row.seq) i--;
    if (i > 0 && p.rows[i - 1]!.seq === row.seq) p.rows[i - 1] = structuredClone(row);
    else p.rows.splice(i, 0, structuredClone(row));
    if (p.rows.length > p.n) (p.rows.shift(), (p.all = false));
    return true;
  }

  private edit(grp: string | null, topic: number | null | undefined, fn: (p: Page) => boolean | null): void {
    for (const k of pageKeys({ grp, topic })) {
      const p = this.m.get(k);
      if (!p) continue;
      const n0 = p.rows.length, d = fn(p);
      if (d === false) this.remove(k);
      else if (d) (this.rows += p.rows.length - n0), this.onChange?.(k);
    }
  }

  keysOf(grp: string | null, topic?: number | null): string[] {
    return pageKeys({ grp, topic });
  }

  has(key: string): boolean {
    return this.m.has(key);
  }

  /** 这页的拷贝 (存边缘用), 不带 stale。 */
  snap(key: string): Page | null {
    const p = this.m.get(key);
    return p ? { rows: p.rows, n: p.n, all: p.all } : null;
  }

  /** 接上边缘存的页 (#1964): 记作 stale; 已在内存不动。 */
  install(key: string, p: Page): void {
    if (this.m.has(key)) return;
    if (this.m.size >= PAGES_MAX || this.rows + p.rows.length > PAGE_ROWS_MAX) this.clear();
    this.m.set(key, { rows: p.rows, n: p.n, all: p.all, stale: true });
    this.rows += p.rows.length;
  }

  /** 原地改或插到旧位置: 那一页作废。 */
  drop(e: At): void {
    for (const k of pageKeys(e)) this.remove(k);
  }

  remove(key: string): void {
    this.rows -= this.m.get(key)?.rows.length ?? 0;
    this.m.delete(key);
  }

  clear(): void {
    this.m.clear();
    this.rows = 0;
  }
}

const PAGE_V = 1;
const newGen = (): string => crypto.randomUUID();

export class EdgePages {
  private q: Promise<unknown> = Promise.resolve();
  private gen: string | null = null;
  private epoch = 0;
  private edits = 0;
  private readonly tried = new Set<string>();
  private readonly queued = new Set<string>();

  constructor(
    readonly memo: PageMemo,
    private readonly edge: PagesEdge | null,
  ) {
    if (edge) memo.onChange = (key) => this.save(edge, key);
  }

  idle(): Promise<unknown> {
    return this.q;
  }

  /** 读这页前: 内存里没有就从边缘接上 (每个实例每页问一次, 作废后再问)。 */
  async load(key: string): Promise<void> {
    const edge = this.edge;
    if (!edge || this.memo.has(key) || this.tried.has(key)) return;
    this.tried.add(key);
    const edits = this.edits;
    const snap = await this.enqueue(async () => {
      const gen = await this.current(edge);
      const s = await edge.get(key);
      return s?.v === PAGE_V && s.gen === gen ? s : null;
    }).catch(() => null);
    if (snap && edits === this.edits && !this.memo.has(key)) this.memo.install(key, snap.page);
  }

  read(key: string, before: number, limit: number, load: () => Envelope[], more: PageMore): Envelope[] {
    return this.memo.read(key, before, limit, load, (after, n) => more(key, after, n));
  }

  put(row: Envelope, grp: string | null, old?: { grp: string | null; topic?: number | null }): void {
    if (old) this.drop(old);
    this.memo.put(row, grp);
  }

  /** 原地改了一行 (seq, 群, 议题不变): 页里有就换成新版 (#1964, 原来整页作废)。 */
  patch(row: Envelope, grp: string | null): void {
    this.memo.patch(row, grp);
    for (const k of this.memo.keysOf(grp, row.topic)) this.cold(k, (p) => PageMemo.patchSnap(p, row));
  }

  /** 按旧号插了一行 (开张卡落定): 落在页里就按号插进去 (#1964, 原来整页作废)。 */
  insert(row: Envelope, grp: string | null): void {
    this.memo.insert(row, grp);
    for (const k of this.memo.keysOf(grp, row.topic)) this.cold(k, (p) => PageMemo.insertSnap(p, row));
  }

  /** 删了一行 (覆盖写换新号) 或别的改动: 那一页作废。 */
  drop(e: { grp: string | null; topic?: number | null }): void {
    for (const k of this.memo.keysOf(e.grp, e.topic)) {
      this.memo.remove(k);
      this.tried.delete(k);
      this.edits++;
      const edge = this.edge;
      if (edge) void this.enqueue(() => edge.drop(k)).catch(() => undefined);
    }
  }

  /** 全部作废 (清群, 清墓碑): 换代号。 */
  clear(): void {
    this.memo.clear();
    this.tried.clear();
    this.edits++;
    this.epoch++;
    const edge = this.edge;
    if (!edge) return;
    const gen = (this.gen = newGen());
    void this.enqueue(() => edge.setGen(gen)).catch(() => undefined);
  }

  // 页不在内存: 改边缘那份 (段外与 stale 的新行不管); fn 回 false 就丢那页
  private cold(key: string, fn: (p: PageSnap) => boolean | null): void {
    const edge = this.edge;
    if (!edge || this.memo.has(key)) return;
    this.edits++;
    const epoch = this.epoch;
    void this.enqueue(async () => {
      const gen = await this.current(edge);
      const s = await edge.get(key);
      if (epoch !== this.epoch || !s || s.v !== PAGE_V || s.gen !== gen) return;
      const page: PageSnap = { ...s.page, rows: [...s.page.rows], stale: true }; // 边缘那份之后新来的行没进去, 按 stale 改
      const d = fn(page);
      if (d === false) await edge.drop(key);
      else if (d) await edge.put(key, { ...s, page: { rows: page.rows, n: page.n, all: page.all } });
    }).catch(() => edge.drop(key).catch(() => undefined));
  }

  private save(edge: PagesEdge, key: string): void {
    if (this.queued.has(key)) return;
    this.queued.add(key);
    const epoch = this.epoch;
    void this.enqueue(async () => {
      this.queued.delete(key);
      const gen = await this.current(edge);
      if (epoch !== this.epoch) return;
      const page = this.memo.snap(key);
      await (page ? edge.put(key, { v: PAGE_V, gen, page }) : edge.drop(key));
    }).catch(() => edge.drop(key).catch(() => undefined));
  }

  private async current(edge: PagesEdge): Promise<string> {
    if (this.gen === null) {
      const got = await edge.gen().catch(() => null);
      if (this.gen === null) {
        this.gen = got ?? newGen();
        if (!got) await edge.setGen(this.gen);
      }
    }
    return this.gen;
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.q.then(fn);
    this.q = p.catch(() => undefined);
    return p;
  }
}
