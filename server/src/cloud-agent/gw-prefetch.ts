import { AsyncLocalStorage } from "node:async_hooks";

// 网关 GET 代取 (#1569): Worker 先替 Hub 把网关原文取回来, Hub 在这一次请求的作用域里按地址重放, DO 不再按墙钟等外部请求
// wait: 只等这么久就先交回 (记 late), 请求在 Worker 后台按 ms 跑完再单独送回; gw: late 时 Hub 按接入认
export type GwFetch = { url: string; token: string; ms: number; wait?: number; gw?: string };
// 取到的: 状态与原文; 超时与连不上记原因, 重放成同样的错
// ms: 单账号补读项 Worker 那边从发出到回来的用时 (#1808 第三刀, quotaFill 看)
export type GwHit = { url: string; status?: number; text?: string; error?: string; timeout?: true; late?: true; gw?: string; ms?: number };
// 代做 (#1673): 回包用不上结果的写 (收回, 补标) 在作用域里只记成清单, Worker 后台做完把结果按 tag 送回 Hub 记账
export type GwCall = { url: string; token: string; method: string; body?: string; ms: number; tag: string };
// ok: 2xx 且 hxoad 没回 ok:false; status 没有就是连不上或超时
export type GwDone = { tag: string; ok: boolean; status?: number; error?: string };
// 新开对话投递 (#1681): 调度接入的接入语交 Worker 投 (建对话, 发第一条, 请网关盯动态), Hub 拿回原文按顺序重放这几把写, DO 不陪等网关
export type GwJob = { base: string; token: string; accountId: string; title: string; text: string; ms: number; watch: boolean };
type JobSlot = { job?: GwJob; undo?: unknown };
// fills: 进作用域时的单账号额度代取结果快照 (#1808 第三刀): 不随写请求清空; 人员池里回收移组的写会清 hits, 之前在时限内回来的补读因此整批丢掉
type Scope = { hits: Map<string, GwHit>; late: Set<string>; defer?: GwCall[]; slot?: JobSlot; posts?: GwHit[]; fills?: GwHit[] };

const TIMEOUT_ERROR = "TimeoutError";
// 单账号额度地址 (#1808 选人顺带补读): 作用域里代取到的这些账号, Hub 当场重放读进读数簿; 晚到的由 Worker 一批送回
const ACCOUNT_QUOTA_RE = /\/accounts\/([^/?]+)\/quota$/;
/** 单账号额度地址里的账号; 不是给 undefined。 */
export const accountQuotaId = (url: string): string | undefined => {
  const m = ACCOUNT_QUOTA_RE.exec(url);
  return m ? decodeURIComponent(m[1]!) : undefined;
};
const scope = new AsyncLocalStorage<Scope>();
const urlOf = (input: RequestInfo | URL): string => (typeof input === "string" ? input : input instanceof URL ? input.href : input.url);

/** 在这些代取结果的作用域里跑 fn; 作用域外 (自己取的路径) 什么都不变。给了 defer 时可代做的写记进它, 不出网。 */
export function withGwHits<T>(list: GwHit[], fn: () => T, defer?: GwCall[]): T {
  const hits = new Map(list.filter((h) => !h.late).map((h) => [h.url, h]));
  // 晚到的单账号补读不算整份额度晚到 (整份照常等)
  const fills = list.filter((h) => accountQuotaId(h.url) !== undefined);
  return scope.run({ hits, late: new Set(list.flatMap((h) => (h.late && h.gw && accountQuotaId(h.url) === undefined ? [h.gw] : []))), fills, ...(defer ? { defer } : {}) }, fn);
}

/** 作用域里还没用掉的代取作废 (#23241 回调处理完调): 作用域里排下的后续 (定时, 后台任务) 再取会话就现取, 不重放早先那份。 */
export const gwHitsDone = (): void => void scope.getStore()?.hits.clear();

/** 这次请求在收代做清单 (Worker 交回的 fill)。 */
export const gwDeferring = (): boolean => !!scope.getStore()?.defer;

/** 这次请求收代做清单时记下这一条并回 true, 调用方不再自己出网; 否则回 false 照原路。 */
export function gwDefer(call: GwCall): boolean {
  const d = scope.getStore()?.defer;
  if (!d) return false;
  d.push(call);
  return true;
}

/** 在收投递活的作用域里跑 fn (Worker 交来的 dispatch-bridge): 回 fn 的结果与记下的活 (没有就是照原路投完了)。 */
export async function withGwJob<T>(fn: () => Promise<T>): Promise<{ out: T; job?: GwJob; undo?: unknown }> {
  const slot: JobSlot = {};
  const out = await scope.run({ hits: new Map(), late: new Set(), slot }, fn);
  return { out, ...slot };
}

/** 收投递活时记下这一件并回 true, 调用方不出网; 已记过一件或不在收活就回 false 照原路。 */
export function gwJobDefer(job: GwJob): boolean {
  const s = scope.getStore()?.slot;
  if (!s || s.job) return false;
  s.job = job;
  return true;
}

/** 在收投递活, 且还没记过。 */
export const gwJobOpen = (): boolean => { const s = scope.getStore()?.slot; return !!s && !s.job; };

/** 这次投递交给了 Worker, 还没投。 */
export const gwJobQueued = (): boolean => !!scope.getStore()?.slot?.job;

/** 投不成时要撤的 (调度方的移组改名), 跟着活一起交给 Worker 再带回来。 */
export function gwJobUndo(undo: unknown): void {
  const s = scope.getStore()?.slot;
  if (s) s.undo = undo;
}

/** Worker 投完带回的写原文: 在这个作用域里同地址的写按顺序各重放一次, 别的照常出网。 */
export const withGwPosts = <T>(posts: GwHit[], fn: () => T): T => scope.run({ hits: new Map(), late: new Set(), posts: [...posts] }, fn);


/** 这次请求 Worker 交回的单账号额度结果 (进作用域时的快照, 含超时/连不上/晚到); 不在代取作用域 (没经 Worker) 给 null。 */
export function gwQuotaHits(): Array<GwHit & { accountId: string }> | null {
  const s = scope.getStore();
  if (!s) return null;
  return (s.fills ?? []).flatMap((h) => {
    const id = accountQuotaId(h.url);
    return id === undefined ? [] : [{ ...h, accountId: id }];
  });
}

/** 这个接入的 wait 项在 Worker 那边没等到, 结果会由 Worker 后台送回。 */
export const gwLate = (gw: string): boolean => !!scope.getStore()?.late.has(gw);

/** 包住出网 fetch: 作用域里有这个地址的 GET 就重放, 别的照常出网; 有写请求后代取全部作废, 改完再读要现取。 */
export function gwReplay(net: typeof fetch): typeof fetch {
  return async (input, init) => {
    const s = scope.getStore();
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const i = s && method !== "GET" ? (s.posts?.findIndex((h) => h.url === urlOf(input)) ?? -1) : -1;
    if (s && method !== "GET" && i < 0) s.hits.clear();
    const hit = i >= 0 ? s!.posts!.splice(i, 1)[0] : s && method === "GET" ? s.hits.get(urlOf(input)) : undefined;
    if (!hit) return net(input, init);
    if (hit.timeout) throw Object.assign(new Error(hit.error ?? TIMEOUT_ERROR), { name: TIMEOUT_ERROR });
    if (hit.error !== undefined) throw new Error(hit.error);
    return new Response(hit.text ?? "", { status: hit.status });
  };
}

async function fetchOne(f: GwFetch, net: typeof fetch): Promise<GwHit> {
  const t0 = Date.now();
  const ms = () => (accountQuotaId(f.url) !== undefined ? { ms: Date.now() - t0 } : {});
  try {
    const res = await net(f.url, { headers: { Authorization: `Bearer ${f.token}` }, signal: AbortSignal.timeout(f.ms) });
    return { url: f.url, status: res.status, text: await res.text(), ...(f.gw ? { gw: f.gw } : {}), ...ms() };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    return { url: f.url, error, ...(e instanceof Error && e.name === TIMEOUT_ERROR ? { timeout: true as const } : {}), ...(f.gw ? { gw: f.gw } : {}), ...ms() };
  }
}

/** Worker 侧: 并行取; 带 wait 的过点没回来先记 late, 它的结果放进 later, 由调用方后台送回。 */
export type GwLater = Promise<GwHit> & { url: string };
export async function gwFetchAll(list: GwFetch[], net: typeof fetch = fetch): Promise<{ hits: GwHit[]; later: GwLater[] }> {
  const later: GwLater[] = [];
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
      later.push(Object.assign(p, { url: f.url }));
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
    const gw = { ...(typeof x.gw === "string" ? { gw: x.gw } : {}), ...(typeof x.ms === "number" && x.ms >= 0 ? { ms: x.ms } : {}) };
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

const JOB_PREFIX = "/api/v1";
const WATCH_MS = 20_000;

async function postOne(url: string, token: string, body: unknown, ms: number, net: typeof fetch): Promise<GwHit> {
  try {
    const res = await net(url, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) });
    return { url, status: res.status, text: await res.text() };
  } catch (e) {
    return { url, error: e instanceof Error ? e.message : String(e), ...(e instanceof Error && e.name === TIMEOUT_ERROR ? { timeout: true as const } : {}) };
  }
}

const okBody = (h: GwHit): Record<string, unknown> | null => {
  if (h.status === undefined || h.status < 200 || h.status > 299) return null;
  try {
    const b = JSON.parse(h.text ?? "") as Record<string, unknown> | null;
    return b && b.ok !== false ? b : null;
  } catch {
    return null;
  }
};

/** Worker 侧: 照云 Agent 插件的写法依次建对话, 发第一条, 请网关盯这个对话; 哪一步没成就停, 原文全部交回 Hub 重放。 */
export async function gwJobRun(job: GwJob, net: typeof fetch = fetch): Promise<GwHit[]> {
  const acc = `${job.base}${JOB_PREFIX}/accounts/${encodeURIComponent(job.accountId)}`;
  const made = await postOne(`${acc}/projects`, job.token, job.title ? { title: job.title } : {}, job.ms, net);
  const p = okBody(made)?.project as { id?: unknown } | undefined;
  if (typeof p?.id !== "string" || !p.id) return [made];
  const sent = await postOne(`${acc}/projects/${encodeURIComponent(p.id)}/messages`, job.token, { text: job.text }, job.ms, net);
  if (!job.watch || typeof okBody(sent)?.messageId !== "string") return [made, sent];
  return [made, sent, await postOne(`${acc}/watch`, job.token, { projectId: p.id }, WATCH_MS, net)];
}
