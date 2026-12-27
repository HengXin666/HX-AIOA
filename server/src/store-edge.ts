import type { TailEdge, TailSnap } from "./store";
import type { PageEdgeSnap, PagesEdge } from "./store-pages";
import type { RepliesEdge, ReplySnap } from "./store-reply-edge";
import type { RunSnap, RunsEdge } from "./store-runs";
import type { TopicEdgeIO, TopicSnap } from "./topic/edge";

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

// 搜索扫过的群流段 (#1687): 同一个 Cache, 每群一键, 另有一键存代号 (gen), 换代即旧段全部不认
const RUNS_HOST = "https://ev-runs.aioa.internal/";
export function runsEdge(instance: string): RunsEdge | null {
  if (typeof caches === "undefined") return null;
  const c = (caches as unknown as { default: Cache }).default;
  const base = RUNS_HOST + encodeURIComponent(instance) + "/";
  const at = (room: string) => base + "r/" + encodeURIComponent(room);
  const json = async <T>(url: string): Promise<T | null> => ((await c.match(url))?.json() ?? null) as Promise<T | null>;
  const put = (url: string, body: unknown) => c.put(url, new Response(JSON.stringify(body), { headers: { "content-type": "application/json", "cache-control": "max-age=86400" } }));
  return {
    gen: async () => (await json<{ gen: string }>(base + "gen"))?.gen ?? null,
    setGen: (gen) => put(base + "gen", { gen }),
    get: (room) => json<RunSnap>(at(room)),
    put: (room, snap) => put(at(room), snap),
    drop: async (room) => void (await c.delete(at(room))),
  };
}

// 回复段 (#1957): 同搜索段, 每群一键, 另一键存代号
const REPLIES_HOST = "https://ev-replies.aioa.internal/";
export function repliesEdge(instance: string): RepliesEdge | null {
  if (typeof caches === "undefined") return null;
  const c = (caches as unknown as { default: Cache }).default;
  const base = REPLIES_HOST + encodeURIComponent(instance) + "/";
  const at = (room: string) => base + "r/" + encodeURIComponent(room);
  const json = async <T>(url: string): Promise<T | null> => ((await c.match(url))?.json() ?? null) as Promise<T | null>;
  const put = (url: string, body: unknown) => c.put(url, new Response(JSON.stringify(body), { headers: { "content-type": "application/json", "cache-control": "max-age=86400" } }));
  return {
    gen: async () => (await json<{ gen: string }>(base + "gen"))?.gen ?? null,
    setGen: (gen) => put(base + "gen", { gen }),
    get: (room) => json<ReplySnap>(at(room)),
    put: (room, snap) => put(at(room), snap),
    drop: async (room) => void (await c.delete(at(room))),
  };
}

// 最新页 (#1964): 每页一键 (g:群 / t:议题), 另一键存代号
const PAGES_HOST = "https://ev-pages.aioa.internal/";
export function pagesEdge(instance: string): PagesEdge | null {
  if (typeof caches === "undefined") return null;
  const c = (caches as unknown as { default: Cache }).default;
  const base = PAGES_HOST + encodeURIComponent(instance) + "/";
  const at = (key: string) => base + "p/" + encodeURIComponent(key);
  const json = async <T>(url: string): Promise<T | null> => ((await c.match(url))?.json() ?? null) as Promise<T | null>;
  const put = (url: string, body: unknown) => c.put(url, new Response(JSON.stringify(body), { headers: { "content-type": "application/json", "cache-control": "max-age=86400" } }));
  return {
    gen: async () => (await json<{ gen: string }>(base + "gen"))?.gen ?? null,
    setGen: (gen) => put(base + "gen", { gen }),
    get: (key) => json<PageEdgeSnap>(at(key)),
    put: (key, snap) => put(at(key), snap),
    drop: async (key) => void (await c.delete(at(key))),
  };
}

// 议题读缓存 (#23965): 同上, 按 Hub 实例分键, 每群一键, 另一键存代号; node 单测里没有 caches
const TOPIC_HOST = "https://topic-stat.aioa.internal/";
export function topicEdge<C>(instance: string): TopicEdgeIO<C> | null {
  if (typeof caches === "undefined") return null;
  const c = (caches as unknown as { default: Cache }).default;
  const base = TOPIC_HOST + encodeURIComponent(instance) + "/";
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
