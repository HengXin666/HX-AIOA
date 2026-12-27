import { DurableObject } from "cloudflare:workers";
import { mainHub } from "../bus/hub-bus";
import type { Env } from "../env";
import { SqlMeter, type SqlMeterReport } from "../sql-meter";
import { HxoaService } from "./service";
import { type Saved, WatchCore, type WatchItem } from "./watch-core";

const KEY = "s";
// 计量落库与主 Hub 对齐 20 分钟 (#1342): 一天 ≤ 72 行写, 小时桶增量不滞后超过 20 分钟
const METER_PERSIST_MS = 20 * 60_000;

/** 只有一个实例 (经 bus/hub-bus 的 watcher(env) 寻址); 存储里只有一行 (清单 + 断线状态), 每次闹钟唤醒读这一行。 */
export class HxoaWatcher extends DurableObject<Env> {
  private core: WatchCore | null = null;
  readonly meter = new SqlMeter(METER_PERSIST_MS);
  private readonly store: DurableObjectStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.store = this.meter.wrap(ctx.storage, "hxoa-watch", env.METER_TAPE);
  }

  /** RPC (主 Hub 的 ctx cf, #1165): 本实例的计量。 */
  async meterReport(prev: boolean): Promise<SqlMeterReport> {
    return this.meter.report(Date.now(), prev);
  }

  private async load(): Promise<WatchCore> {
    if (this.core) return this.core;
    const saved = await this.store.get<Saved>(KEY);
    this.core = new WatchCore((c) => new HxoaService(this.env, undefined as unknown as SqlStorage, c.u).activityAt(c.base, c.token), saved);
    return this.core;
  }

  private async save(core: WatchCore): Promise<void> {
    if (core.size) await this.store.put(KEY, core.saved);
    else await this.store.delete(KEY);
  }

  /** RPC (Hub): 要盯的接入整份同步过来; 有接入就保证闹钟在走, 没有就停。 */
  async sync(list: WatchItem[]): Promise<void> {
    const core = await this.load();
    if (core.sync(list)) await this.save(core);
    const cur = await this.store.getAlarm();
    if (core.size && cur === null) await this.store.setAlarm(Date.now() + core.watch.nextIn());
    else if (!core.size && cur !== null) await this.store.deleteAlarm();
  }

  override async alarm(): Promise<void> {
    const core = await this.load();
    if (!core.size) return;
    const { ops, save } = await core.tick();
    if (save) await this.save(core);
    if (ops.length) {
      const hub = mainHub(this.env);
      await hub.hxoaWatch(ops).catch((e: unknown) => console.error("hxoa 提醒交给 Hub 失败:", e));
    }
    // 节奏同 Hub 里的轮询 (#1043 片7): 有事在做 30 秒, 空闲 5 分钟; 这一轮后没有要盯的就不再续 (#1961, sync 来了再设)
    if (core.size) await this.store.setAlarm(Date.now() + core.watch.nextIn());
  }
}
