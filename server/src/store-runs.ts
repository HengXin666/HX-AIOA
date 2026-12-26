import type { Envelope } from "@hx-aioa/protocol";
import { insertBySeq, type Run, type ScanRuns } from "./store-rev";

// 搜索扫过的群流段跨冷唤醒保留 (#1687): 每群一份存边缘缓存 (同 ev 尾巴快照, 不占 DO 行读写), 冷实例搜这个群前接上。
// 段在内存时内存为准, 改过就排队回存; 不在内存时写入经同一条队列改边缘那份; 换代号 (gen) 作废全部。
export type RunSnap = { v: number; gen: string; run: Run };
export type RunsEdge = {
  gen(): Promise<string | null>;
  setGen(gen: string): Promise<void>;
  get(room: string): Promise<RunSnap | null>;
  put(room: string, snap: RunSnap): Promise<void>;
  drop(room: string): Promise<void>;
};

const RUN_V = 1;
const PRUNE_EXACT = 200; // 清墓碑时逐行摘出段的上限 (#1794)
const newGen = (): string => crypto.randomUUID();

export class EdgeRuns {
  private q: Promise<unknown> = Promise.resolve();
  private gen: string | null = null;
  private epoch = 0; // 换代次数: 排队时记下, 轮到时变了就不写
  private edits = 0; // 不在内存的段被改写的次数: 接段期间变了就不接
  private readonly tried = new Set<string>();
  private readonly queued = new Set<Run>();

  constructor(
    private readonly runs: ScanRuns,
    private readonly edge: RunsEdge | null,
  ) {
    if (!edge) return;
    runs.onChange = (room, run) => this.save(edge, room, run);
    runs.onEvict = (room) => this.tried.delete(room);
  }

  idle(): Promise<unknown> {
    return this.q;
  }

  /** 搜这个群前: 内存里没有它的段就从边缘接上 (每个实例每群问一次, 淘汰后再问)。 */
  async load(room: string): Promise<void> {
    const edge = this.edge;
    if (!edge || this.runs.has(room) || this.tried.has(room)) return;
    this.tried.add(room);
    const edits = this.edits;
    const snap = await this.enqueue(async () => {
      const gen = await this.current(edge);
      const s = await edge.get(room);
      return s?.v === RUN_V && s.gen === gen ? s : null;
    }).catch(() => null);
    if (snap && edits === this.edits && !this.runs.has(room)) this.runs.install(room, snap.run);
  }

  /** 这一行没了 (覆盖写删旧插新, 挪进议题, 撤回换号); room 是它原来的群。 */
  gone(seq: number, room: string | null): void {
    this.runs.gone(seq);
    if (room !== null) this.cold(room, seq, (rows, i) => void rows.splice(i, 1));
  }

  /** 群流里按旧号插了一行 (开张卡落定): 段里与边缘那份都按 seq 插进去, 不再整群作废 (#1794)。 */
  insert(ev: Envelope, room: string): void {
    this.runs.insert(room, ev);
    this.cold(room, ev.seq, (rows) => insertBySeq(rows, ev), true);
  }

  /** 原地改了这一行 (seq, 群, 议题不变)。 */
  patch(ev: Envelope, room: string | null): void {
    this.runs.patch(ev);
    if (room !== null && ev.topic == null) this.cold(room, ev.seq, (rows, i) => void (rows[i] = ev));
  }

  /** 清墓碑前 (#1794): 经 ev_gone 索引取被清的行, 段里只摘掉它们 (原来整份换代, 下一次搜索各群重扫), 超过上限才换代; 回被清的最大 seq, 没有回 0。 */
  pruned(sql: SqlStorage, cutoff: number): number {
    const gone = sql.exec<{ seq: number; grp: string | null; topic: number | null }>("SELECT seq, grp, topic FROM ev WHERE gone < ? LIMIT ?", cutoff, PRUNE_EXACT + 1).toArray();
    if (gone.length > PRUNE_EXACT) {
      this.drop();
      return sql.exec<{ m: number | null }>("SELECT MAX(seq) AS m FROM ev WHERE gone < ?", cutoff).one().m ?? 0;
    }
    for (const g of gone) this.gone(g.seq, g.topic == null ? g.grp : null);
    return gone.reduce((a, g) => Math.max(a, g.seq), 0);
  }

  /** 这个群的段整份作废 (清群, 段中间插了行)。 */
  forget(room: string): void {
    this.runs.forget(room);
    this.tried.delete(room);
    this.edits++;
    const edge = this.edge;
    if (edge) void this.enqueue(() => edge.drop(room)).catch(() => undefined);
  }

  /** 全部作废 (清墓碑, 尾巴快照对不上): 换代号, 边缘里旧代的段都不再认。 */
  drop(): void {
    this.runs.drop();
    this.tried.clear();
    this.edits++;
    this.epoch++;
    const edge = this.edge;
    if (!edge) return;
    const gen = (this.gen = newGen());
    void this.enqueue(() => edge.setGen(gen)).catch(() => undefined);
  }

  // add: 这一行原来不在段里 (插入), 只要落在 [lo, hi) 就改; 否则要段里找得到这一行
  private cold(room: string, seq: number, apply: (rows: Envelope[], i: number) => void, add = false): void {
    const edge = this.edge;
    if (!edge || this.runs.has(room)) return;
    this.edits++;
    const epoch = this.epoch;
    void this.enqueue(async () => {
      const gen = await this.current(edge);
      const s = await edge.get(room);
      if (epoch !== this.epoch || !s || s.v !== RUN_V || s.gen !== gen || seq < s.run.lo || seq >= s.run.hi) return;
      const i = s.run.rows.findIndex((e) => e.seq === seq);
      if (i < 0 && !add) return;
      apply(s.run.rows, i);
      await edge.put(room, s);
    }).catch(() => edge.drop(room).catch(() => undefined));
  }

  private save(edge: RunsEdge, room: string, run: Run): void {
    if (this.queued.has(run)) return;
    this.queued.add(run);
    const epoch = this.epoch;
    void this.enqueue(async () => {
      this.queued.delete(run);
      const gen = await this.current(edge);
      if (epoch === this.epoch) await edge.put(room, { v: RUN_V, gen, run });
    }).catch(() => edge.drop(room).catch(() => undefined));
  }

  // 只在队列里调: 这个实例第一次用时取边缘的代号, 没有就立一个
  private async current(edge: RunsEdge): Promise<string> {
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
