import { DurableObject } from "cloudflare:workers";
import { HUB_NAME } from "../constants";
import type { Env } from "../env";
import { HxoaService } from "./service";
import { WATCH_EVERY_MS } from "./watch";
import { type Saved, WatchCore, type WatchItem } from "./watch-core";

const KEY = "s";

/** 只有一个实例 (idFromName(WATCHER_NAME)); 存储里只有一行 (清单 + 断线状态), 每次闹钟唤醒读这一行。 */
export class HxoaWatcher extends DurableObject<Env> {
  private core: WatchCore | null = null;

  private async load(): Promise<WatchCore> {
    if (this.core) return this.core;
    const saved = await this.ctx.storage.get<Saved>(KEY);
    this.core = new WatchCore((c) => new HxoaService(this.env, undefined as unknown as SqlStorage, c.u).activityAt(c.base, c.token), saved);
    return this.core;
  }

  private async save(core: WatchCore): Promise<void> {
    if (core.size) await this.ctx.storage.put(KEY, core.saved);
    else await this.ctx.storage.delete(KEY);
  }

  /** RPC (Hub): 要盯的接入整份同步过来; 有接入就保证闹钟在走, 没有就停。 */
  async sync(list: WatchItem[]): Promise<void> {
    const core = await this.load();
    if (core.sync(list)) await this.save(core);
    const cur = await this.ctx.storage.getAlarm();
    if (core.size && cur === null) await this.ctx.storage.setAlarm(Date.now() + WATCH_EVERY_MS);
    else if (!core.size && cur !== null) await this.ctx.storage.deleteAlarm();
  }

  override async alarm(): Promise<void> {
    const core = await this.load();
    if (!core.size) return;
    const { ops, save } = await core.tick();
    if (save) await this.save(core);
    if (ops.length) {
      const hub = this.env.HUB.get(this.env.HUB.idFromName(HUB_NAME));
      await hub.hxoaWatch(ops).catch((e: unknown) => console.error("hxoa 提醒交给 Hub 失败:", e));
    }
    // 节奏同 Hub 里的轮询 (#1043 片7): 有事在做 30 秒, 空闲 5 分钟
    await this.ctx.storage.setAlarm(Date.now() + core.watch.nextIn());
  }
}
