import { PRUNE_BATCH } from "../constants";
import { KEEP_MS, type HubRuns, type RunRow, type RunsVia } from "./run-hub";
import { agentsTouch } from "../ctx/agents-touch";

export type { RunRow } from "./run-hub";

// 内存最多留这么多行, 超了丢最早放进来的 (一周内一个账号远到不了)
const MEM_MAX = 4096;
const keyOf = (gateway: string, mid: string) => `${gateway}\n${mid}`;
const rowKey = (r: RunRow) => keyOf(r.gateway, r.messageId);

/**
 * 一个账号的回合派生态 (#1439): DO 活着时内存 Map 是读写处, 写同步改内存, 经切点 cloud-agent.runs.store 异步落后端 (hxoad, 不行退回 Hub 表);
 * 落后端排在一条串行链上, 发送 → 落定 → 归档不会乱序; 读先内存, 没命中再按切点问后端。
 * 第一次经 hxoad 存成功时开始把这个账号还在 Hub 表里近一周的行搬过去: 每次最多 PRUNE_BATCH 行 (#1470), 这批搬成才删这批的 Hub 行, 不成下次再搬, 剩下的下一次接着搬。
 */
export class RunStore {
  private readonly mem = new Map<string, RunRow>();
  // list 由 hxoad 答过的接入: 之后的写都经内存, 窗口不更宽, 条数不更多就不再问后端
  private readonly listed = new Map<string, { since: number; limit: number }>();
  private tail: Promise<void> | null = null;
  private moved = false;

  constructor(
    private readonly uid: string,
    private readonly via: () => RunsVia,
    private readonly hub: HubRuns,
    private readonly gateways: () => string[],
  ) {}

  private keep(r: RunRow): RunRow {
    agentsTouch();
    const k = rowKey(r);
    this.mem.delete(k);
    this.mem.set(k, r);
    if (this.mem.size > MEM_MAX) {
      while (this.mem.size > MEM_MAX) this.mem.delete(this.mem.keys().next().value!);
      this.listed.clear();
    }
    return r;
  }

  // 链空闲时当场起跑 (没有切面时与直接写库同一拍), 否则排在上一笔后面; 出错只记, 不打断调用方
  private enqueue(task: () => Promise<void>): void {
    const run = () => task().catch((e: unknown) => console.warn("回合派生态落后端失败:", e instanceof Error ? e.message : String(e)));
    const p = this.tail ? this.tail.then(run) : run();
    this.tail = p;
    void p.then(() => {
      if (this.tail === p) this.tail = null;
    });
  }

  private async persist(rows: RunRow[], now: number): Promise<void> {
    const out = await this.via()({ op: "put", uid: this.uid, rows });
    if (out.by && !this.moved) await this.migrate(now);
  }

  private async migrate(now = Date.now()): Promise<void> {
    // 一批不超过 hxoad pstore 一次 PUT 的上限 (500)
    const old = this.hub.since(this.gateways(), now - KEEP_MS, PRUNE_BATCH);
    if (old.length) {
      const rows = old.map((r) => this.mem.get(rowKey(r)) ?? r);
      if (!(await this.via()({ op: "put", uid: this.uid, rows })).by) return;
      this.hub.removeRows(old);
    }
    if (old.length < PRUNE_BATCH) this.moved = true;
  }

  /** 整行覆盖写: 内存当场改, 后端排队写; now 定存量迁移的一周界线, 调用方有时钟就传 (测试不随真实日期变)。 */
  put(r: RunRow, now = Date.now()): void {
    this.keep(r);
    this.enqueue(() => this.persist([r], now));
  }

  /** 只看内存 (同步调用方用, 如回收后推盯梢行)。 */
  cached(gateway: string, messageId: string): RunRow | undefined {
    return this.mem.get(keyOf(gateway, messageId));
  }

  async get(gateway: string, messageId: string): Promise<RunRow | undefined> {
    const k = keyOf(gateway, messageId);
    const hit = this.mem.get(k);
    if (hit) return hit;
    const r = (await this.via()({ op: "get", uid: this.uid, gateway, messageId })).rows?.[0];
    // 等后端时内存可能已写进更新的
    return this.mem.get(k) ?? (r ? this.keep(r) : undefined);
  }

  /** 改一条: change 回 null 不改; 没有这条或没改返回 false。 */
  async update(gateway: string, messageId: string, change: (r: RunRow) => RunRow | null): Promise<boolean> {
    if (!(await this.get(gateway, messageId))) return false;
    const next = change(this.mem.get(keyOf(gateway, messageId))!);
    if (!next) return false;
    this.put(next);
    return true;
  }

  /** 这个接入 since 以来的, 新的在前, 最多 limit 条; 内存与后端合并, 内存为准。 */
  async list(gateway: string, since: number, limit: number): Promise<RunRow[]> {
    const seen = this.listed.get(gateway);
    if (!seen || since < seen.since || limit > seen.limit) {
      const out = await this.via()({ op: "list", uid: this.uid, gateway, since, limit });
      for (const r of out.rows ?? []) if (!this.mem.has(rowKey(r))) this.keep(r);
      if (out.by) this.listed.set(gateway, { since, limit });
    }
    return [...this.mem.values()].filter((r) => r.gateway === gateway && r.at >= since).sort((a, b) => b.at - a.at).slice(0, limit);
  }

  /** 内存里 since 以来的 (定时跟进用)。 */
  recent(since: number): RunRow[] {
    return [...this.mem.values()].filter((r) => r.at >= since);
  }

  /** DO 回收后第一次跟进: 把这些接入近期的从后端读进内存。 */
  async hydrate(gateways: string[], since: number, limit: number): Promise<void> {
    for (const g of gateways) await this.list(g, since, limit);
  }

  /** 删这些接入的全部 (停用插件); 先等排队的写落下, 返回 Hub 表删掉的行。 */
  async drop(gateways: string[]): Promise<RunRow[]> {
    await this.flush();
    for (const [k, r] of this.mem) if (gateways.includes(r.gateway)) this.mem.delete(k);
    this.listed.clear();
    return (await this.via()({ op: "drop", uid: this.uid, gateways })).rows ?? [];
  }

  /** 每天的清理: 内存里也丢掉一周前的。 */
  trim(cut: number): void {
    for (const [k, r] of this.mem) if (r.at < cut) this.mem.delete(k);
  }

  /** 定时补迁 (不发送): 探一次后端, 是 hxoad 才在串行链上搬存量, 探的错抛给调用方。 */
  async settle(gateway: string, now = Date.now()): Promise<void> {
    if (this.moved) return;
    const out = await this.via()({ op: "list", uid: this.uid, gateway, since: now, limit: 1 });
    if (out.by) this.enqueue(async () => (this.moved ? undefined : this.migrate(now)));
    await this.flush();
  }

  /** 等排队的写都落下 (单测与停用前用)。 */
  async flush(): Promise<void> {
    while (this.tail) await this.tail;
  }
}
