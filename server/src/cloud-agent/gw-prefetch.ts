import { AsyncLocalStorage } from "node:async_hooks";

// 网关 GET 代取 (#1569): Worker 先替 Hub 把网关原文取回来, Hub 在这一次请求的作用域里按地址重放, DO 不再按墙钟等外部请求
// wait: 只等这么久就先交回 (记 late), 请求在 Worker 后台按 ms 跑完再单独送回; gw: late 时 Hub 按接入认
export type GwFetch = { url: string; token: string; ms: number; wait?: number; gw?: string };
// 取到的: 状态与原文; 超时与连不上记原因, 重放成同样的错
export type GwHit = { url: string; status?: number; text?: string; error?: string; timeout?: true; late?: true; gw?: string };
// 代做 (#1673): 回包用不上结果的写 (收回, 补标) 在作用域里只记成清单, Worker 后台做完把结果按 tag 送回 Hub 记账
export type GwCall = { url: string; token: string; method: string; body?: string; ms: number; tag: string };
// ok: 2xx 且 hxoad 没回 ok:false; status 没有就是连不上或超时
export type GwDone = { tag: string; ok: boolean; status?: number; error?: string };
type Scope = { hits: Map<string, GwHit>; late: Set<string>; defer?: GwCall[] };

const TIMEOUT_ERROR = "TimeoutError";
const scope = new AsyncLocalStorage<Scope>();
const urlOf = (input: RequestInfo | URL): string => (typeof input === "string" ? input : input instanceof URL ? input.href : input.url);

/** 在这些代取结果的作用域里跑 fn; 作用域外 (自己取的路径) 什么都不变。给了 defer 时可代做的写记进它, 不出网。 */
export function withGwHits<T>(list: GwHit[], fn: () => T, defer?: GwCall[]): T {
  const hits = new Map(list.filter((h) => !h.late).map((h) => [h.url, h]));
  return scope.run({ hits, late: new Set(list.flatMap((h) => (h.late && h.gw ? [h.gw] : []))), ...(defer ? { defer } : {}) }, fn);
}

/** 这次请求在收代做清单 (Worker 交回的 fill)。 */
export const gwDeferring = (): boolean => !!scope.getStore()?.defer;

/** 这次请求收代做清单时记下这一条并回 true, 调用方不再自己出网; 否则回 false 照原路。 */
export function gwDefer(call: GwCall): boolean {
  const d = scope.getStore()?.defer;
  if (!d) return false;
  d.push(call);
  return true;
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

async function callOne(c: GwCall, net: typeof fetch): Promise<GwDone> {
  try {
    const res = await net(c.url, { method: c.method, headers: { Authorization: `Bearer ${c.token}`, ...(c.body === undefined ? {} : { "Content-Type": "application/json" }) }, ...(c.body === undefined ? {} : { body: c.body }), signal: AbortSignal.timeout(c.ms) });
    const body = (await res.json().catch(() => null)) as { ok?: unknown } | null;
    return { tag: c.tag, ok: res.ok && body?.ok !== false, status: res.status };
  } catch (e) {
    return { tag: c.tag, ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Worker 侧: 代做清单并行跑, 每条按自己的超时。 */
export const gwCallAll = (list: GwCall[], net: typeof fetch = fetch): Promise<GwDone[]> => Promise.all(list.map((c) => callOne(c, net)));

/** 代做清单从 Hub 回包头里读出来: 形状不对的丢掉。 */
export function parseGwCalls(raw: string | null): GwCall[] {
  let list: unknown;
  try {
    list = raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  return list.filter((c): c is GwCall => !!c && typeof c === "object" && ["url", "token", "method", "tag"].every((k) => typeof (c as Record<string, unknown>)[k] === "string") && typeof (c as GwCall).ms === "number");
}

/** Worker 送回的代做结果: 只收形状对的项。 */
export function parseGwDone(body: unknown): GwDone[] {
  const list = (body as { done?: unknown })?.done;
  if (!Array.isArray(list)) return [];
  return list.flatMap((d): GwDone[] => {
    if (!d || typeof d !== "object" || typeof (d as GwDone).tag !== "string" || typeof (d as GwDone).ok !== "boolean") return [];
    const x = d as GwDone;
    return [{ tag: x.tag, ok: x.ok, ...(typeof x.status === "number" ? { status: x.status } : {}), ...(typeof x.error === "string" ? { error: x.error } : {}) }];
  });
}
