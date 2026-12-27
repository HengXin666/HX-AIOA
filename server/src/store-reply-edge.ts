import type { Envelope } from "@hx-aioa/protocol";
import { entryInsert, entryPatch, entryRemove, type ReplyEdit, type ReplyEntry, type ReplyMemo } from "./store-reply";

// 回复段跨冷唤醒保留 (#1957, 同 store-runs.ts 的搜索段 #1687): 每群一份存边缘缓存 (不占 DO 行读写), 冷实例问 turn / thread 前接上。
// 群在内存时内存为准, 改过就排队整群回存 (被挤掉的键随之从边缘去掉); 不在内存时按旧号插行, 删行, 原地改经同一条队列改边缘那份;
// 新来的行不改边缘那份: 接上的段记作 stale, 读时只读 top 之后缺的那截。清群丢这群, 清墓碑 / 清全部换代号作废全部。
export type ReplySnap = { v: number; gen: string; entries: [number, ReplyEntry][] };
export type RepliesEdge = {
  gen(): Promise<string | null>;
  setGen(gen: string): Promise<void>;
  get(room: string): Promise<ReplySnap | null>;
  put(room: string, snap: ReplySnap): Promise<void>;
  drop(room: string): Promise<void>;
};

const REPLY_V = 1;
const newGen = (): string => crypto.randomUUID();

export class EdgeReplies {
  private q: Promise<unknown> = Promise.resolve();
  private gen: string | null = null;
  private epoch = 0; // 换代次数: 排队时记下, 轮到时变了就不写
  private edits = 0; // 不在内存的群被改写的次数: 接段期间变了就不接
  private readonly tried = new Set<string>();
  private readonly queued = new Set<string>();

  constructor(
    private readonly memo: ReplyMemo,
    private readonly edge: RepliesEdge | null,
  ) {
    if (edge) memo.onChange = (room) => this.save(edge, room);
  }

  idle(): Promise<unknown> {
    return this.q;
  }

  /** 问这个群的回复段前: 内存里没有它的段就从边缘接上 (每个实例每群问一次, 群被清后再问)。 */
  async load(room: string): Promise<void> {
    const edge = this.edge;
    if (!edge || this.memo.has(room) || this.tried.has(room)) return;
    this.tried.add(room);
    const edits = this.edits;
    const snap = await this.enqueue(async () => {
      const gen = await this.current(edge);
      const s = await edge.get(room);
      return s?.v === REPLY_V && s.gen === gen ? s : null;
    }).catch(() => null);
    if (snap && edits === this.edits && !this.memo.has(room)) this.memo.install(snap.entries.filter(([, e]) => e.room === room));
  }

  insert(row: Envelope, room: string | null): void {
    this.memo.insert(row, room);
    this.cold(room, (k, e) => entryInsert(k, e, row));
  }

  remove(seq: number, room: string | null): void {
    this.memo.remove(seq, room);
    this.cold(room, (k, e) => entryRemove(k, e, seq));
  }

  patch(row: Envelope, room: string | null): void {
    this.memo.patch(row, room);
    this.cold(room, (k, e) => entryPatch(k, e, row));
  }

  /** 这个群的段整份作废 (清群)。 */
  forget(room: string): void {
    this.memo.dropRoom(room);
    this.tried.delete(room);
    this.edits++;
    const edge = this.edge;
    if (edge) void this.enqueue(() => edge.drop(room)).catch(() => undefined);
  }

  /** 全部作废 (清墓碑, 清全部, 内存超限): 换代号, 边缘里旧代的段都不再认。 */
  drop(): void {
    this.memo.clear();
    this.tried.clear();
    this.edits++;
    this.epoch++;
    const edge = this.edge;
    if (!edge) return;
    const gen = (this.gen = newGen());
    void this.enqueue(() => edge.setGen(gen)).catch(() => undefined);
  }

  // 群不在内存: 改边缘那份 (段都当 stale, 段外的行不管); 读写失败就丢这群
  private cold(room: string | null, fn: (k: number, e: ReplyEntry) => ReplyEdit): void {
    const edge = this.edge;
    if (!edge || room === null || this.memo.has(room)) return;
    this.edits++;
    const epoch = this.epoch;
    void this.enqueue(async () => {
      const gen = await this.current(edge);
      const s = await edge.get(room);
      if (epoch !== this.epoch || !s || s.v !== REPLY_V || s.gen !== gen) return;
      let hit = false;
      const entries: [number, ReplyEntry][] = [];
      for (const [k, e] of s.entries) {
        const c: ReplyEntry = { ...e, rows: [...e.rows], stale: true };
        const d = fn(k, c);
        hit ||= d !== 0;
        if (d !== -1) entries.push([k, { ...c, stale: undefined }]);
      }
      if (hit) await edge.put(room, { ...s, entries });
    }).catch(() => edge.drop(room).catch(() => undefined));
  }

  private save(edge: RepliesEdge, room: string): void {
    if (this.queued.has(room)) return;
    this.queued.add(room);
    const epoch = this.epoch;
    void this.enqueue(async () => {
      this.queued.delete(room);
      const gen = await this.current(edge);
      if (epoch !== this.epoch) return;
      const entries = this.memo.entriesOf(room).map(([k, e]) => [k, { ...e, stale: undefined }] as [number, ReplyEntry]);
      await (entries.length ? edge.put(room, { v: REPLY_V, gen, entries }) : edge.drop(room));
    }).catch(() => edge.drop(room).catch(() => undefined));
  }

  // 只在队列里调: 这个实例第一次用时取边缘的代号, 没有就立一个
  private async current(edge: RepliesEdge): Promise<string> {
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
export { ReplyMemo } from "./store-reply";
