import type { HxoaActivity } from "@hx-aioa/protocol";
import type { PluginNotice } from "../plugins/sdk/notify";
import { HxoaDown, type HxoaDownState } from "./service";
import { HxoaWatch, type WatchConn } from "./watch";

// 关键节点与断线提醒外包 (#1080): 每 30 秒拉一次 hxoa 活动原来是 Hub 的闹钟, 空闲时每个闹钟都把 Hub 整个唤醒一次
// (所有模块的构造与迁移检查都要跑, 一天至少 2,880 次)。挪到这个只存一行的小 DO 里轮询, 只有真要提醒或断线状态变了才叫 Hub。
export const WATCHER_NAME = "hxoa-watch";

/** Hub 同步过来的一条要盯的接入: 令牌仍是 Hub 加密过的密文, 这里只在拉活动时解开。 */
export type WatchItem = WatchConn & { base: string; token: string; down?: HxoaDownState };

/** 一轮里要 Hub 做的事, 攒成一次 RPC; 空闲时一轮什么都没有, 不叫 Hub。 */
export type WatchOp =
  | { t: "notify"; u: string; n: PluginNotice }
  | { t: "down"; u: string; id: string; at: number }
  | { t: "sent"; u: string; id: string }
  | { t: "up"; u: string; id: string };

export type Saved = { list: WatchItem[]; down: Record<string, HxoaDownState> };

const keyOf = (c: { u: string; id: string }) => `${c.u}:${c.id}`;
// 同步时比较用, 断线状态以这里为准, 不算进去
const sig = (list: WatchItem[]) => JSON.stringify(list.map(({ down: _d, ...c }) => c));

/** 纯逻辑部分 (不依赖 DO 运行时, 单测直接用): 一份要盯的清单, 断线状态, 和每轮的 Hub 操作。 */
export class WatchCore {
  private s: Saved = { list: [], down: {} };
  private ops: WatchOp[] = [];
  private dirty = false;
  readonly watch: HxoaWatch;

  constructor(
    private readonly activityAt: (c: WatchItem) => Promise<HxoaActivity>,
    saved?: Saved,
  ) {
    if (saved) this.s = saved;
    const item = (c: WatchConn) => this.s.list.find((x) => keyOf(x) === keyOf(c));
    this.watch = new HxoaWatch({
      conns: () => this.s.list,
      enabled: () => true,
      activity: (u, id) => {
        const c = item({ u, id, name: "" });
        if (!c) return Promise.reject(new Error("接入已不在"));
        return this.activityAt(c);
      },
      notify: async (u, n) => void this.ops.push({ t: "notify", u, n }),
      isDown: (e) => e instanceof HxoaDown,
      down: (c, now) => {
        const k = keyOf(c);
        const cur = this.s.down[k];
        if (cur) return cur;
        const st = { since: now, sent: false };
        this.s.down[k] = st;
        this.dirty = true;
        this.ops.push({ t: "down", u: c.u, id: c.id, at: now });
        return st;
      },
      downSent: (c) => {
        const cur = this.s.down[keyOf(c)];
        if (cur) cur.sent = true;
        this.dirty = true;
        this.ops.push({ t: "sent", u: c.u, id: c.id });
      },
      up: (c) => {
        const k = keyOf(c);
        const cur = this.s.down[k];
        if (!cur) return null;
        delete this.s.down[k];
        this.dirty = true;
        this.ops.push({ t: "up", u: c.u, id: c.id });
        return cur;
      },
    });
  }

  get saved(): Saved {
    return this.s;
  }

  get size(): number {
    return this.s.list.length;
  }

  /** Hub 同步清单; 返回要不要落库 (清单没变就不写)。Hub 记着的断线状态只在这里还没有时接过来。 */
  sync(list: WatchItem[]): boolean {
    const keys = new Set(list.map(keyOf));
    const down: Record<string, HxoaDownState> = {};
    for (const c of list) {
      const k = keyOf(c);
      const st = this.s.down[k] ?? c.down;
      if (st) down[k] = st;
    }
    for (const k of Object.keys(this.s.down)) if (!keys.has(k)) this.dirty = true;
    const changed = sig(list) !== sig(this.s.list) || JSON.stringify(down) !== JSON.stringify(this.s.down) || this.dirty;
    this.s = { list: list.map(({ down: _d, ...c }) => c), down };
    this.dirty = false;
    return changed;
  }

  /** 跑一轮, 返回这一轮要 Hub 做的事与要不要落库。 */
  async tick(now = Date.now()): Promise<{ ops: WatchOp[]; save: boolean }> {
    await this.watch.tick(now);
    const out = { ops: this.ops, save: this.dirty };
    this.ops = [];
    this.dirty = false;
    return out;
  }
}

