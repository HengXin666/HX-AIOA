import type { Topic } from "@hx-aioa/protocol";

// 议题读缓存跨冷唤醒 (#23965): Hub 每次唤醒都冷, #1524 的按议题汇总与群级议题表只在内存, 每次冷读整群重算 (topic_stat 千行级);
// 按群存一份进边缘缓存 (同 #1687 store-runs.ts 的段, Cache API 不占 DO 行读写), 冷实例列议题或读议题前接上。
// 内存为准: 接上后的改动先改内存再排队回存整群一份; 没接上的群有写入时先接上再改 (接上时跳过期间作废的议题); 不知道哪些议题变了就换代号作废全部。
export type TopicSnap<C> = { v: number; gen: string; lists: [string, Topic[] | number][]; per: [number, C][] };
export type TopicEdgeIO<C> = {
  gen(): Promise<string | null>;
  setGen(gen: string): Promise<void>;
  get(room: string): Promise<TopicSnap<C> | null>;
  put(room: string, snap: TopicSnap<C>): Promise<void>;
  drop(room: string): Promise<void>;
};

export const TOPIC_SNAP_V = 1;

// 实现同 store-edge.ts: 按 Hub 实例分键, 每群一键, 另一键存代号; node 单测里没有 caches
const HOST = "https://topic-stat.aioa.internal/";
export function topicEdge<C>(instance: string): TopicEdgeIO<C> | null {
  if (typeof caches === "undefined") return null;
  const c = (caches as unknown as { default: Cache }).default;
  const base = HOST + encodeURIComponent(instance) + "/";
  const at = (room: string) => base + "r/" + encodeURIComponent(room);
  const json = async <T>(url: string): Promise<T | null> => ((await c.match(url))?.json() ?? null) as Promise<T | null>;
  const put = (url: string, body: unknown) => c.put(url, new Response(JSON.stringify(body), { headers: { "content-type": "application/json", "cache-control": "max-age=86400" } }));
  return {
    gen: async () => (await json<{ gen: string }>(base + "gen"))?.gen ?? null,
    setGen: (gen) => put(base + "gen", { gen }),
    get: (room) => json<TopicSnap<C>>(at(room)),
    put: (room, snap) => put(at(room), snap),
    drop: async (room) => void (await c.delete(at(room))),
  };
}

/** 群里待接上时作废的东西: 这些议题的汇总, 群级议题表。 */
export type Stale = { topics: Set<number>; lists: boolean };

/** 队列与代号 (同 EdgeRuns): 边缘读写串行, 换代后排着的旧写不落。 */
export class EdgeQueue {
  private q: Promise<unknown> = Promise.resolve();
  private gen: string | null = null;
  epoch = 0;

  constructor(private readonly io: { gen(): Promise<string | null>; setGen(gen: string): Promise<void> }) {}

  idle(): Promise<unknown> {
    return this.q;
  }

  run<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.q.then(fn);
    this.q = p.catch(() => undefined);
    return p;
  }

  /** 只在队列里调: 这个实例第一次用时取边缘的代号, 没有就立一个。 */
  async current(): Promise<string> {
    if (this.gen === null) {
      const got = await this.io.gen().catch(() => null);
      if (this.gen === null) {
        this.gen = got ?? crypto.randomUUID();
        if (!got) await this.io.setGen(this.gen);
      }
    }
    return this.gen;
  }

  /** 全部作废: 换代号。 */
  renew(): void {
    this.epoch++;
    const gen = (this.gen = crypto.randomUUID());
    void this.run(() => this.io.setGen(gen)).catch(() => undefined);
  }
}
