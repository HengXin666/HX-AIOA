import { AsyncLocalStorage } from "node:async_hooks";

// 网关 GET 代取 (#1569): Worker 先替 Hub 把网关原文取回来, Hub 在这一次请求的作用域里按地址重放, DO 不再按墙钟等外部请求
export type GwFetch = { url: string; token: string; ms: number; soft?: true };
// 取到的: 状态与原文; 超时与连不上记原因, 重放成同样的错; late 是 soft 项没在 ms 内回来
export type GwHit = { url: string; status?: number; text?: string; error?: string; timeout?: true; late?: true };
type Scope = { hits: Map<string, GwHit>; late: boolean };

const TIMEOUT_ERROR = "TimeoutError";
const scope = new AsyncLocalStorage<Scope>();
const urlOf = (input: RequestInfo | URL): string => (typeof input === "string" ? input : input instanceof URL ? input.href : input.url);

/** 在这些代取结果的作用域里跑 fn; 作用域外 (自己取的路径) 什么都不变。 */
export function withGwHits<T>(list: GwHit[], fn: () => T): T {
  const hits = new Map(list.filter((h) => !h.late).map((h) => [h.url, h]));
  return scope.run({ hits, late: list.some((h) => h.late) }, fn);
}

/** soft 项在 Worker 那边已经等满了: 列表别再等它, 直接走 "还在取" 的分支。 */
export const gwWait = (ms: number): number => (scope.getStore()?.late ? 0 : ms);

/** 包住出网 fetch: 作用域里有这个地址的 GET 就重放, 别的照常出网; 有写请求后代取全部作废, 改完再读要现取。 */
export function gwReplay(net: typeof fetch): typeof fetch {
  return async (input, init) => {
    const s = scope.getStore();
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (s && method !== "GET") s.hits.clear();
    const hit = s && method === "GET" ? s.hits.get(urlOf(input)) : undefined;
    if (!hit) return net(input, init);
    if (hit.timeout) throw Object.assign(new Error(hit.error ?? TIMEOUT_ERROR), { name: TIMEOUT_ERROR });
    if (hit.error !== undefined) throw new Error(hit.error);
    return new Response(hit.text ?? "", { status: hit.status });
  };
}

/** Worker 侧: 并行取, 带回状态与原文; soft 项超时记 late (Hub 自己再取), 其余超时与连不上记原因。 */
export function gwFetchAll(list: GwFetch[], net: typeof fetch = fetch): Promise<GwHit[]> {
  return Promise.all(
    list.map(async (f): Promise<GwHit> => {
      try {
        const res = await net(f.url, { headers: { Authorization: `Bearer ${f.token}` }, signal: AbortSignal.timeout(f.ms) });
        return { url: f.url, status: res.status, text: await res.text() };
      } catch (e) {
        const error = e instanceof Error ? e.message : String(e);
        if (!(e instanceof Error && e.name === TIMEOUT_ERROR)) return { url: f.url, error };
        return f.soft ? { url: f.url, late: true } : { url: f.url, error, timeout: true };
      }
    }),
  );
}

/** 交回 Hub 的正文: 只收形状对的项, 别的丢掉 (丢了就是 Hub 自己取)。 */
export function parseGwHits(body: unknown): GwHit[] {
  const list = (body as { hits?: unknown })?.hits;
  if (!Array.isArray(list)) return [];
  return list.flatMap((h): GwHit[] => {
    if (!h || typeof h !== "object" || typeof (h as GwHit).url !== "string") return [];
    const x = h as GwHit;
    if (x.late === true) return [{ url: x.url, late: true }];
    if (typeof x.error === "string") return [{ url: x.url, error: x.error, ...(x.timeout === true ? { timeout: true as const } : {}) }];
    return typeof x.status === "number" && x.status >= 200 && x.status <= 599 && typeof x.text === "string" ? [{ url: x.url, status: x.status, text: x.text }] : [];
  });
}
