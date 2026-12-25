import { AsyncLocalStorage } from "node:async_hooks";

// 网关 GET 代取 (#1569): Worker 先替 Hub 把网关原文取回来, Hub 在这一次请求的作用域里按地址重放, DO 不再按墙钟等外部请求
// wait: 只等这么久就先交回 (记 late), 请求在 Worker 后台按 ms 跑完再单独送回; gw: late 时 Hub 按接入认
export type GwFetch = { url: string; token: string; ms: number; wait?: number; gw?: string };
// 取到的: 状态与原文; 超时与连不上记原因, 重放成同样的错
export type GwHit = { url: string; status?: number; text?: string; error?: string; timeout?: true; late?: true; gw?: string };
type Scope = { hits: Map<string, GwHit>; late: Set<string> };

const TIMEOUT_ERROR = "TimeoutError";
const scope = new AsyncLocalStorage<Scope>();
const urlOf = (input: RequestInfo | URL): string => (typeof input === "string" ? input : input instanceof URL ? input.href : input.url);

/** 在这些代取结果的作用域里跑 fn; 作用域外 (自己取的路径) 什么都不变。 */
export function withGwHits<T>(list: GwHit[], fn: () => T): T {
  const hits = new Map(list.filter((h) => !h.late).map((h) => [h.url, h]));
  return scope.run({ hits, late: new Set(list.flatMap((h) => (h.late && h.gw ? [h.gw] : []))) }, fn);
}

/** 这个接入的 wait 项在 Worker 那边没等到, 结果会由 Worker 后台送回。 */
export const gwLate = (gw: string): boolean => !!scope.getStore()?.late.has(gw);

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

async function fetchOne(f: GwFetch, net: typeof fetch): Promise<GwHit> {
  try {
    const res = await net(f.url, { headers: { Authorization: `Bearer ${f.token}` }, signal: AbortSignal.timeout(f.ms) });
    return { url: f.url, status: res.status, text: await res.text(), ...(f.gw ? { gw: f.gw } : {}) };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    return { url: f.url, error, ...(e instanceof Error && e.name === TIMEOUT_ERROR ? { timeout: true as const } : {}), ...(f.gw ? { gw: f.gw } : {}) };
  }
}

/** Worker 侧: 并行取; 带 wait 的过点没回来先记 late, 它的结果放进 later, 由调用方后台送回。 */
export async function gwFetchAll(list: GwFetch[], net: typeof fetch = fetch): Promise<{ hits: GwHit[]; later: Array<Promise<GwHit>> }> {
  const later: Array<Promise<GwHit>> = [];
  const hits = await Promise.all(
    list.map(async (f): Promise<GwHit> => {
      const p = fetchOne(f, net);
      const wait = f.wait;
      if (wait === undefined) return p;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<null>((r) => (timer = setTimeout(() => r(null), wait)));
      const got = await Promise.race([p, late]);
      if (timer) clearTimeout(timer);
      if (got) return got;
      later.push(p);
      return { url: f.url, late: true, ...(f.gw ? { gw: f.gw } : {}) };
    }),
  );
  return { hits, later };
}

/** 交回 Hub 的正文: 只收形状对的项, 别的丢掉 (丢了就是 Hub 自己取)。 */
export function parseGwHits(body: unknown): GwHit[] {
  const list = (body as { hits?: unknown })?.hits;
  if (!Array.isArray(list)) return [];
  return list.flatMap((h): GwHit[] => {
    if (!h || typeof h !== "object" || typeof (h as GwHit).url !== "string") return [];
    const x = h as GwHit;
    const gw = typeof x.gw === "string" ? { gw: x.gw } : {};
    if (x.late === true) return gw.gw ? [{ url: x.url, late: true, ...gw }] : [];
    if (typeof x.error === "string") return [{ url: x.url, error: x.error, ...(x.timeout === true ? { timeout: true as const } : {}), ...gw }];
    return typeof x.status === "number" && x.status >= 200 && x.status <= 599 && typeof x.text === "string" ? [{ url: x.url, status: x.status, text: x.text, ...gw }] : [];
  });
}
