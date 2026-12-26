import type { TailEdge, TailSnap } from "./store";

// 边缘缓存实现 (#1389): 同 cf-cache.ts, Cache API 跨实例回收还在, 不占 DO 行写; 按 Hub 实例分键, 子号各一份; node 单测里没有 caches
const TAIL_HOST = "https://ev-tail.aioa.internal/";
export function tailEdge(instance: string): TailEdge | null {
  if (typeof caches === "undefined") return null;
  const c = (caches as unknown as { default: Cache }).default;
  const url = TAIL_HOST + encodeURIComponent(instance);
  return {
    get: async () => ((await c.match(url))?.json() ?? null) as Promise<TailSnap | null>,
    put: async (snap) => void (await c.put(url, new Response(JSON.stringify(snap), { headers: { "content-type": "application/json", "cache-control": "max-age=86400" } }))),
    drop: async () => void (await c.delete(url)),
  };
}
