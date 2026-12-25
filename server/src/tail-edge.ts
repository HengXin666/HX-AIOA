import type { TailEdge, TailSnap } from "./store";

// ev 尾巴快照的边缘缓存 (#1389): 同 cf-cache.ts, Cache API 跨实例回收还在, 不占 DO 行写; 按 Hub 实例分键, 子号各自一份
const HOST = "https://ev-tail.aioa.internal/";
const MAX_AGE_S = 86_400;

export function tailEdge(instance: string): TailEdge | null {
  // 单元测试 (node) 里没有 caches
  if (typeof caches === "undefined") return null;
  const c = (caches as unknown as { default: Cache }).default;
  const url = HOST + encodeURIComponent(instance);
  return {
    async get() {
      const res = await c.match(url);
      return res ? ((await res.json()) as TailSnap) : null;
    },
    async put(snap) {
      await c.put(url, new Response(JSON.stringify(snap), { headers: { "content-type": "application/json", "cache-control": `max-age=${MAX_AGE_S}` } }));
    },
    async drop() {
      await c.delete(url);
    },
  };
}
