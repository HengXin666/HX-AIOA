import type { Core } from "../core";
import { SEP, vpsStore, type VpsStoreReq, type VpsStoreRes } from "../feed-store";

// 跨群读记录 (#723 读防护, 回合执行记录里那几行) 存主人 VPS (#1971): 原来每记一条进 Hub 库 ctx_read (行 + 主键 + 索引 3 行写),
// 2026-12-26 全天写 1,677 行 (559 条)。按 (令牌, 任务群) 一键一份, 只留近 7 天最多 READ_CAP 条; 存进 VPS 的不进 CF。
// 叠层没接 VPS (单测, 工具) 或 VPS 刚存不进时照改前写库; 读时库里的与 VPS 的合起来, 可见的执行记录不变。
export const NS_READS = "aioa.ctx_read";
export const READ_KEEP_MS = 7 * 86_400_000;
const READ_CAP = 500;
const RETRY_MS = 60_000;

export type ReadRow = { room: string; what: string; denied: string; at: number };
type Item = ReadRow & { gid: string; task: string };

const keyOf = (gid: string, task: string) => gid + SEP + task;

export class ReadLog {
  private readonly cache = new Map<string, ReadRow[]>(); // VPS 里那一份 (取过或写过的键)
  private pending: Item[] = [];
  private q: Promise<void> = Promise.resolve();
  private downAt = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly core: () => Core,
    private readonly call: (req: VpsStoreReq) => Promise<VpsStoreRes> = (req) => vpsStore(this.core(), NS_READS, req),
  ) {}

  /** 记一条: VPS 路子通就排进本实例队列, 微任务后一批存; 不通照改前写库。 */
  note(gid: string, task: string, room: string, what: string, denied: string, now = Date.now()): void {
    const store = this.core().ctx.store;
    if (!store.vp.can(now) || now - this.downAt < RETRY_MS) return store.noteRead(gid, task, room, what, denied, now);
    this.pending.push({ gid, task, room, what, denied, at: now });
    if (this.pending.length === 1) this.q = this.q.then(() => this.flush());
  }

  /** 等队列存完 (单测与读之前用)。 */
  idle(): Promise<void> {
    return this.q;
  }

  private async flush(): Promise<void> {
    const batch = this.pending;
    this.pending = [];
    if (!batch.length) return;
    const by = new Map<string, Item[]>();
    for (const r of batch) by.set(keyOf(r.gid, r.task), [...(by.get(keyOf(r.gid, r.task)) ?? []), r]);
    const core = this.core();
    try {
      await this.load([...by.keys()]);
      const cut = Date.now() - READ_KEEP_MS;
      const records = [...by].map(([key, rows]) => {
        const all = [...(this.cache.get(key) ?? []), ...rows.map(({ room, what, denied, at }) => ({ room, what, denied, at }))].filter((r) => r.at > cut).slice(-READ_CAP);
        return { key, value: { rows: all } };
      });
      await this.call({ op: "put", records });
      for (const r of records) this.cache.set(r.key, r.value.rows);
    } catch (e) {
      this.downAt = Date.now();
      console.warn("跨群读记录存 VPS 失败, 照写库:", e instanceof Error ? e.message : String(e));
      for (const r of batch) core.ctx.store.noteRead(r.gid, r.task, r.room, r.what, r.denied, r.at);
    }
  }

  private async load(keys: string[]): Promise<void> {
    const miss = keys.filter((k) => !this.cache.has(k));
    if (!miss.length) return;
    const got = await this.call({ op: "get", keys: miss });
    const found = new Map((got.records ?? []).map((r) => [r.key, (r.value as { rows?: ReadRow[] } | null)?.rows ?? []]));
    for (const k of miss) this.cache.set(k, found.get(k) ?? []);
  }

  /** 这把令牌在这个任务群 [from, to] 的跨群读: 库里的 (改前与存不进时写的) 并上 VPS 的, 按时间排, 最多 50 条; VPS 取不到只给库里的。 */
  async reads(gid: string, task: string, from: number, to: number): Promise<ReadRow[]> {
    await this.idle();
    const db = this.core().ctx.store.reads(gid, task, from, to);
    let vps: ReadRow[] = [];
    try {
      await this.load([keyOf(gid, task)]);
      vps = (this.cache.get(keyOf(gid, task)) ?? []).filter((r) => r.at >= from && r.at <= to);
    } catch (e) {
      console.warn("取跨群读记录失败, 只给库里的:", e instanceof Error ? e.message : String(e));
    }
    return [...db, ...vps].sort((a, b) => a.at - b.at).slice(0, 50);
  }
}
