import { KV_TIMERS } from "./constants";

// 往后推的闹钟改写合批 (#1961): 旧闹钟离到点不到这么久时, 请求收尾按此刻最早到期补写一次
export const SETTLE_MS = 30_000;

// DO 只有一个闹钟: 多个定时任务 (兜底推送, 聚合窗口, 确认超时) 共用, 闹钟总是设在最早的到期时间
// 软定时 (#1367): 插件声明的名字只记内存不进定时表, 实例回收就丢; 到期任务由插件从自己的源头推导, 闹钟本体照常触发
export class Timers {
  private readonly soft = new Map<string, number>();
  private readonly softNames = new Set<string>();
  // 本实例里报过到 (设过, 清过或已探过一次) 的软定时
  private readonly heard = new Set<string>();
  private draining = false;
  // 闹钟处理中 (#1610): 硬定时的设/清记在这份表上, 处理完只写一次 KV (到期名字的删除与 run 里重排合成一次)
  private batch: { map: Record<string, number>; changed: boolean } | null = null;
  // 马上到期的软定时 (#22729): 不把闹钟设成现在 (1 行写 + 一次唤醒), 本实例当场排一次 drain, 等同闹钟立刻响; 没注册 run 时照旧设闹钟
  run: ((name: string) => Promise<void>) | null = null;
  private q: Promise<void> = Promise.resolve();
  private kicked = false;
  // 闹钟比需要的早 (#1961): 最早到期往后推时不改写, 记下现在闹钟的时刻, 等 settle 或它到点时再对齐
  private early: number | null = null;

  constructor(private readonly storage: DurableObjectStorage) {}

  /** 计量入口名 (#1676): 声明过的软定时名字有限, 记全名 (分得清同一插件的几个闹钟); 其余带 id 的只记前缀。 */
  labelOf(name: string): string {
    return this.softNames.has(name) ? name : name.split(":")[0]!;
  }

  /** 声明哪些名字是软定时 (插件宿主建起时调)。 */
  declareSoft(names: readonly string[]): void {
    for (const n of names) this.softNames.add(n);
  }

  private async load(): Promise<Record<string, number>> {
    if (this.batch) return this.batch.map;
    return (await this.storage.get<Record<string, number>>(KV_TIMERS)) ?? {};
  }

  // 定时表变了才写 (#1043); 闹钟时间没变不重设; 一次闹钟处理中不设, 处理完统一设一次 (#1367)
  private async save(map: Record<string, number>, changed = true, force = false): Promise<void> {
    if (this.batch) {
      this.batch.changed ||= changed;
      return;
    }
    if (changed) {
      if (Object.keys(map).length) await this.storage.put(KV_TIMERS, map);
      else await this.storage.delete(KV_TIMERS);
    }
    if (!this.draining) await this.sync(map, force);
  }

  // 闹钟只提前不推后 (#1961): 最早到期比现在的闹钟晚就先不写 (早醒只会白醒一次, 不会误点), 留给 settle 或闹钟到点合成一次; force 是对齐到真正的最早到期
  private async sync(map: Record<string, number>, force = false): Promise<void> {
    let next = Math.min(...Object.values(map), ...this.soft.values());
    const cur = await this.storage.getAlarm();
    // 冷实例里还有软定时没报到: 闹钟只许提前不许推后, 免得把它的那次弄丢 (最多多醒一次)
    if (cur !== null && [...this.softNames].some((n) => !this.heard.has(n))) next = Math.min(next, cur);
    this.early = null;
    if (Number.isFinite(next)) {
      if (cur !== null && cur < next && !force) this.early = cur;
      else if (cur !== next) await this.storage.setAlarm(next);
    } else if (cur !== null) await this.storage.deleteAlarm();
  }

  /** 请求收尾 (#1961): 闹钟早于需要且再过 SETTLE_MS 就到点时, 按此刻的最早到期补写一次, 省掉那次白醒; 其余时候不读不写。 */
  async settle(now = Date.now()): Promise<void> {
    if (this.early === null || this.draining || this.early - now > SETTLE_MS) return;
    await this.sync(await this.load(), true);
  }

  async get(name: string): Promise<number | undefined> {
    return this.soft.get(name) ?? (await this.load())[name];
  }

  // keepEarlier: 已有更早的同名定时不推迟 (用于合并多条兜底推送); 软定时只改内存
  async set(name: string, due: number, keepEarlier = false): Promise<void> {
    if (this.softNames.has(name)) {
      this.heard.add(name);
      const cur = this.soft.get(name);
      if (cur === due || (keepEarlier && cur !== undefined && cur <= due)) return;
      this.soft.set(name, due);
      if (this.draining) return;
      if (this.run && due <= Date.now() && (await this.storage.getAlarm()) !== null) return this.kick();
      await this.sync(await this.load());
      return;
    }
    const map = await this.load();
    const cur = map[name];
    if (cur === due || (keepEarlier && cur !== undefined && cur <= due)) return;
    map[name] = due;
    await this.save(map);
  }

  async clear(name: string): Promise<void> {
    if (this.softNames.has(name)) {
      this.heard.add(name);
      if (this.soft.delete(name) && !this.draining) await this.sync(await this.load());
      return;
    }
    const map = await this.load();
    if (!(name in map)) return;
    delete map[name];
    await this.save(map);
  }

  /**
   * 闹钟到点: 取出全部到期的名字逐个交给 run, 处理完只写一次定时表 (到期的删掉, run 里重排的记上; 没变不写), 只设一次闹钟。
   * 本实例还没报到的软定时也交出去探一次 (回收后内存没了, 由它按源头推导到期任务)。
   */
  drain(now: number, run: (name: string) => Promise<void>): Promise<void> {
    const out = this.q.then(() => this.drainNow(now, run));
    this.q = out.catch(() => undefined);
    return out;
  }

  // 闹钟本体还在 (实例回收了就由它兜底到点), 这里排在当前任务之后跑一次 drain; 同一刻多次只排一次
  private kick(): void {
    if (this.kicked) return;
    this.kicked = true;
    setTimeout(() => {
      this.kicked = false;
      const run = this.run;
      if (run) void this.drain(Date.now(), run).catch((e: unknown) => console.error("软定时当场处理失败:", e));
    }, 0);
  }

  private async drainNow(now: number, run: (name: string) => Promise<void>): Promise<void> {
    this.draining = true;
    const map = await this.load();
    const batch: { map: Record<string, number>; changed: boolean } = { map, changed: false };
    this.batch = batch;
    try {
      const due = Object.keys(map).filter((k) => (map[k] ?? 0) <= now);
      for (const k of due) delete map[k];
      batch.changed = due.length > 0;
      for (const n of this.softNames) {
        if (!this.heard.has(n) || (this.soft.get(n) ?? Infinity) <= now) {
          this.heard.add(n);
          this.soft.delete(n);
          due.push(n);
        }
      }
      for (const name of due) await run(name);
    } finally {
      this.batch = null;
      this.draining = false;
      await this.save(batch.map, batch.changed, true);
    }
  }
}
