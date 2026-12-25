import type { Kv } from "./ns";

// webhook 健康时跳过定时同步 (#1190): 某仓库近 FRESH_MS 收到过 webhook, 它的变化已经推过来了, 30 分钟一轮的 REST 同步可以跳过;
// 但每 FULL_MS 至少全量对一次账 (每天 ≤ 3 轮), 防漏事件。只用现有 cron, 不加定时器。
export const HOOK_FRESH_MS = 2 * 3_600_000;
export const FULL_SYNC_MS = 8 * 3_600_000;
// 同一仓库的时间戳变化不到这么久不落库: 一条 KV 记全部仓库, webhook 再密每仓库每 30 分钟最多写一次 (休眠后最多把 webhook 时间看早 30 分钟, 仍在 2 小时窗口里)
const PERSIST_GAP_MS = 30 * 60_000;
// 全量同步时间 (#1388): 落旧了只会让某个仓库早于 8 小时再全量一次, 不会漏, 所以 2 小时才落一次 (原来每轮 cron 一次)
const FULL_PERSIST_GAP_MS = 2 * 3_600_000;

type Seen = { hook: Record<string, number>; full: Record<string, number> };

/** 每个仓库最近一次 webhook 与最近一次全量同步的时间 (仓库名小写)。内存一份, 按间隔落一条 KV。 */
export class HookFresh {
  private seen: Seen | null = null;
  private saved: Seen = { hook: {}, full: {} };

  constructor(
    private readonly kv: Kv,
    private readonly key: string,
  ) {}

  private async load(): Promise<Seen> {
    if (!this.seen) {
      const s = (await this.kv.get<Seen>(this.key)) ?? { hook: {}, full: {} };
      this.seen = { hook: { ...s.hook }, full: { ...s.full } };
      this.saved = { hook: { ...s.hook }, full: { ...s.full } };
    }
    return this.seen;
  }

  private async mark(kind: keyof Seen, repos: string[], now: number): Promise<void> {
    const s = await this.load();
    let dirty = false;
    for (const r of repos) {
      const k = r.toLowerCase();
      s[kind][k] = now;
      if (now - (this.saved[kind][k] ?? 0) >= (kind === "full" ? FULL_PERSIST_GAP_MS : PERSIST_GAP_MS)) dirty = true;
    }
    if (!dirty) return;
    await this.kv.put(this.key, s);
    this.saved = { hook: { ...s.hook }, full: { ...s.full } };
  }

  /** webhook 到了: 记这个仓库。 */
  hook(repo: string, now = Date.now()): Promise<void> {
    return repo ? this.mark("hook", [repo], now) : Promise.resolve();
  }

  /** 定时同步真的同步了这些仓库。 */
  synced(repos: string[], now = Date.now()): Promise<void> {
    return repos.length ? this.mark("full", repos, now) : Promise.resolve();
  }

  /** 这个仓库本轮可以跳过: 近 HOOK_FRESH_MS 收到过 webhook, 且离上次全量不到 FULL_SYNC_MS。 */
  async skip(repo: string, now = Date.now()): Promise<boolean> {
    const s = await this.load();
    const k = repo.toLowerCase();
    return now - (s.hook[k] ?? -Infinity) < HOOK_FRESH_MS && now - (s.full[k] ?? -Infinity) < FULL_SYNC_MS;
  }
}
