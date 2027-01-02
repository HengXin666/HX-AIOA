import { CLOUD_AGENT_TIMEOUT_MS, CTX_AGENTS_QUERY, PATH_CTX_AGENTS, localFailCounts, type CtxAgents } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import { accountQuotaId, gwFetchAll, parseGwHits, withGwHits, type GwFetch, type GwHit, type GwLater } from "../cloud-agent/gw-prefetch";
import { cachedAccountQuota } from "../cloud-agent/account-ops";
import { GwNextCache, HEADER_GW_NEXT, HEADER_GW_USED, gwNextFetches, gwNextKey, gwNextWho, parseGwNext, type GwNext, type NextEdge } from "./agents-next";
import { PREFIX } from "../cloud-agent/service";
import { CODE_NOT_FOUND, ERR_NOT_FOUND, GET, POST } from "../constants";
import type { Core } from "../core";
import { ApiFail, json, readJson } from "../http";
import { HEADER_UPGRADE } from "./constants";
import { failWindow } from "./dispatch-fail";
import { agentsCore, QUOTA_MS, QUOTA_TTL_MS, QUOTA_WAIT_MS, quotaMap, quotaSlots, serviceOf } from "./dispatch";
import { laterStale, settleLater, workerLost } from "./quota-later";
import { wholeQuotaOff } from "../cloud-agent/quota-known";
import { fillPlan, settleFills } from "./quota-fill";
import type { GrantPoints } from "./grant-points";
import type { CtxReq } from "./route";
import { grantOwnerOf } from "./store-gone";
import { dispatchPickLocal, localPool, shadowsOf } from "./local-pool";

// 人员池的网关等待移出 DO (#1569): 只有 Worker 会加这两个头, 外部带来的在 Worker 剥掉
export const HEADER_GW_PLAN = "X-Aioa-Gw-Plan";
export const HEADER_GW_FILL = "X-Aioa-Gw-Fill";
// Worker 后台取完的慢额度送回
export const HEADER_GW_LATER = "X-Aioa-Gw-Later";
const ON = "1";
const WORKSPACE = "/workspace";
const QUOTA = "/quota";
// Worker 后台取额度的超时 (#23573): waitUntil 在回包后最多再撑 30 秒, 超过的取法会被掐掉送不回, Hub 等满 QUOTA_MS 后记 lost 改在 DO 里自取 (每次按墙钟计 DO 时长);
// 取法从开始算 30 秒内必有结果 (列表最多等 8 秒 + 回包后 waitUntil 余量), 超时也送回, Hub 照它重放成同样的超时报错
export const QUOTA_LATER_MS = 30_000;

type AgentsIn = GrantPoints["ctx.dispatch.agents"]["in"];

function agentsInput(c: CtxReq): AgentsIn {
  const q = c.url.searchParams;
  const group = q.get(CTX_AGENTS_QUERY.group)?.trim();
  const platform = q.get(CTX_AGENTS_QUERY.platform)?.trim();
  const pick = q.get(CTX_AGENTS_QUERY.pick) === ON;
  return { grant: c.grant, quota: pick || q.get(CTX_AGENTS_QUERY.quota) === ON, ...(pick ? { pick } : {}), ...(group ? { group } : {}), ...(q.get(CTX_AGENTS_QUERY.full) === ON ? { full: true } : {}), ...(platform ? { platform } : {}) };
}

/** GET /ctx/agents: 人员池, 经切点 ctx.dispatch.agents (带 pick 再过 ctx.dispatch.pick, 本地行一并给进候选, 可派的回 pickLocal, 影子期不进 pick)。 */
export function agents(c: CtxReq): Promise<Response> {
  const input = agentsInput(c);
  const pick = c.url.searchParams.get(CTX_AGENTS_QUERY.pick) === ON;
  return aop.run(c.core, "ctx.dispatch.agents", input, agentsCore(c.core)).then(async (r) => {
    const loc = await localsOf(c.core, c.grant.uid);
    if (!pick) return json({ ...r, ...loc });
    const { local, ...p } = await aop.run(c.core, "ctx.dispatch.pick", { grant: c.grant, agents: r.agents, ...(loc.locals ? { locals: loc.locals } : {}) }, dispatchPickLocal);
    return json({ ...r, ...p, ...(local?.length ? { pickLocal: local } : {}), fails: failWindow(c.core, () => true, Date.now(), (gid) => grantOwnerOf(c.core, gid) === c.grant.uid).counts, ...loc });
  });
}

/** 人员池里的本地 Agent (#2419): 行, 影子换人记录与按失败分类的影子计数 (#2492, 不并进 fails), 没有就不带。 */
async function localsOf(core: Core, uid: string): Promise<Pick<CtxAgents, "locals" | "localShadow" | "localFails">> {
  const locals = await localPool(core, uid);
  const shadow = await shadowsOf(core, uid);
  const fails = localFailCounts(shadow);
  return { ...(locals.length ? { locals } : {}), ...(shadow.length ? { localShadow: shadow } : {}), ...(Object.keys(fails).length ? { localFails: fails } : {}) };
}

/** GET /ctx/status: 只取人员池的本地行 (读副本合成的人员池没有本地行时 CLI 补这一问), 要 dispatch 同 ctx agents。 */
export async function localsRoute(c: CtxReq): Promise<Response> {
  return json({ locals: [], ...(await localsOf(c.core, c.grant.uid)) });
}

/** 每条接入要从网关取的: 工作区每次都取; 整份额度带 until (Hub 额度缓存到这一刻都还新鲜, 在取的按取完的时限算), Worker 回送丢过的不列 (Hub 自己取); 不归颁发人或没开插件给 null, 照原路走。 */
async function planParts(core: Core, input: AgentsIn, now = Date.now()): Promise<Omit<GwNext, "key"> | null> {
  let svc;
  try {
    svc = serviceOf(core, input.grant);
  } catch {
    return null;
  }
  const slots = quotaSlots.get(svc);
  const ws: GwFetch[] = [];
  const quota: GwNext["quota"] = [];
  const fill: GwFetch[] = [];
  for (const gw of await svc.list()) {
    const d = await svc.direct(gw.id);
    ws.push({ url: d.base + PREFIX + WORKSPACE, token: d.token, ms: CLOUD_AGENT_TIMEOUT_MS });
    const slot = slots?.get(gw.id);
    const flying = !!slot?.flight && !laterStale(svc.uid, gw.id, QUOTA_MS, now);
    const until = flying ? now + QUOTA_MS : slot?.map ? slot.at + QUOTA_TTL_MS : 0;
    // 只等列表的等待上限, 慢的在 Worker 后台按原超时取完送回
    // 整份 /quota 熔断里 (#1808) Worker 也不取, 不再每次让网关对全部账号打一遍上游
    if (!workerLost(svc.uid, gw.id, now) && !wholeQuotaOff(svc.uid, gw.id, now)) quota.push({ url: d.base + PREFIX + QUOTA, token: d.token, ms: QUOTA_LATER_MS, wait: QUOTA_WAIT_MS, gw: gw.id, until });
    // 选人顺带补读 (#1808): 上次排下的单账号额度, Worker 只等列表的等待上限, 慢的 (网关经代理读上游) 在 Worker 后台按原超时取完一批送回
    for (const id of fillPlan(svc.uid, gw.id)) fill.push({ url: `${d.base}${PREFIX}/accounts/${encodeURIComponent(id)}/quota`, token: d.token, ms: QUOTA_LATER_MS, wait: QUOTA_WAIT_MS, gw: gw.id });
  }
  return { ws, quota, ...(fill.length ? { fill } : {}) };
}

/** 这次要从网关取的 GET: 每条接入的工作区, 要额度且缓存过期 (也没在取) 的再加整份额度; 不归颁发人或没开插件给空, 照原路走。 */
export async function agentsPlan(core: Core, input: AgentsIn): Promise<GwFetch[]> {
  const now = Date.now();
  const p = await planParts(core, input, now);
  return p ? gwNextFetches({ key: "", ...p }, !!(input.quota || input.full), now) : [];
}

/** 下一次的清单 (#1611): 回人员池之后算, 额度缓存的时限是这次取完的; 没有接入给 null。 */
async function nextOf(core: Core, input: AgentsIn): Promise<GwNext | null> {
  const p = await planParts(core, input);
  return p && p.ws.length ? { key: gwNextKey(p.ws, p.quota), ...p } : null;
}

/** GET 路由: Worker 带 plan 头时回要取的清单 (鉴权已过), 清单空或没带头照原路。 */
export async function agentsRoute(c: CtxReq): Promise<Response> {
  if (c.req.headers.get(HEADER_GW_PLAN) !== ON) return agents(c);
  const list = await agentsPlan(c.core, agentsInput(c));
  if (!list.length) return agents(c);
  const res = json({ fetch: list });
  res.headers.set(HEADER_GW_PLAN, ON);
  return res;
}

/** POST 路由: 只认 Worker 带 fill 头交回的代取结果, 在它们的作用域里照原路跑; 别的当路径不存在。 */
export async function agentsFill(c: CtxReq): Promise<Response> {
  if (c.req.headers.get(HEADER_GW_LATER) === ON) return agentsLater(c);
  if (c.req.headers.get(HEADER_GW_FILL) !== ON) throw new ApiFail(404, CODE_NOT_FOUND, ERR_NOT_FOUND);
  const input = agentsInput(c);
  const body = (await readJson(c.req)) as { hits?: unknown; later?: unknown } | null;
  let hits = parseGwHits(body);
  // Worker 按记着的清单代取的 (#1611): 接入或令牌变了就对不上, 这次结果不用, 照原路在 Hub 现取
  const used = c.req.headers.get(HEADER_GW_USED);
  // 上一次调用的慢额度并进这一次交回 (#23241, 不再单独送一拍): 先对清单 (交回前的状态), 再交给在等的那份, 补取清单按交完的状态算
  const later = parseGwHits({ hits: body?.later });
  if (used !== null) {
    const p = await planParts(c.core, input);
    const same = !!p && gwNextKey(p.ws, p.quota) === used;
    settleAll(c, later);
    if (!same) hits = [];
    else {
      // 记着的清单按上回的时限没带额度, 其实已过期且没人在取 (#23573, 如上一份在 Worker 超时了): 回清单让 Worker 补取再交一次, 不在 DO 里自己取
      const now = await planParts(c.core, input);
      const miss = now && (input.quota || input.full) ? now.quota.filter((q) => q.until <= Date.now() && !hits.some((h) => h.url === q.url)).map(({ until: _, ...f }) => f) : [];
      if (miss.length) {
        const res = json({ fetch: miss });
        res.headers.set(HEADER_GW_PLAN, ON);
        return res;
      }
    }
  } else settleAll(c, later);
  const res = await withGwHits(hits, () => agents(c));
  const next = res.ok ? await nextOf(c.core, input).catch(() => null) : null;
  if (next) res.headers.set(HEADER_GW_NEXT, JSON.stringify(next));
  return res;
}

/** Worker 送回慢额度: 交给在等的那份 (解析与报错同自己取), 没人等就先存着。 */
async function agentsLater(c: CtxReq): Promise<Response> {
  settleAll(c, parseGwHits(await readJson(c.req)));
  return new Response(null, { status: 204 });
}

function settleAll(c: CtxReq, list: GwHit[]): void {
  if (!list.length) return;
  const svc = serviceOf(c.core, c.grant);
  // 晚到的单账号补读 (#1808): 逐条在它的作用域里照原路读一次进读数簿 (重放, 不出网); 超时与连不上记原因短退避 (第三刀), 结果计进 quotaFill
  const fills = list.flatMap((h) => {
    const id = accountQuotaId(h.url);
    return id === undefined || !h.gw ? [] : [{ ...h, accountId: id }];
  });
  if (fills.length) void settleFills(svc.uid, fills, (h) => h.gw, (a) => cachedAccountQuota(svc, a.gateway, a.accountId).then((r) => r.q));
  for (const hit of list) {
    const gw = hit.gw;
    if (accountQuotaId(hit.url) !== undefined) continue;
    // Worker 那边连不上就不重放它的错, 在 Hub 照原路现取; 超时 (网关慢) 照样重放 (#23573): Hub 再取一遍只会在 DO 里再等满超时
    const ok = hit.error === undefined || hit.timeout === true;
    if (gw) settleLater(svc.uid, gw, (accounts) => withGwHits(ok ? [hit] : [], () => quotaMap(svc, gw, accounts)), ok);
  }
}

export type HubStub = { fetch(req: Request): Promise<Response> };

// Worker 实例里按令牌记的下一次清单 (#1611)
const nexts = new GwNextCache();

/** Worker 实例里按令牌存的慢额度 (#23241): 后台取完先存着, 并进这把令牌下一次调用的交回; 存久了 (Hub 早已作废那次等待) 就丢。 */
export class GwLateStore {
  private readonly m = new Map<string, { hit: GwHit; at: number }[]>();
  constructor(private readonly ttl = 2 * QUOTA_LATER_MS, private readonly max = 256) {}
  add(who: string, hit: GwHit, now = Date.now()): void {
    if (!this.m.has(who) && this.m.size >= this.max) this.m.delete(this.m.keys().next().value as string);
    const list = (this.m.get(who) ?? []).filter((x) => x.hit.gw !== hit.gw);
    this.m.set(who, [...list, { hit, at: now }]);
  }
  take(who: string, now = Date.now()): GwHit[] {
    const list = this.m.get(who) ?? [];
    this.m.delete(who);
    return list.filter((x) => now - x.at <= this.ttl).map((x) => x.hit);
  }
}
const lates = new GwLateStore();

/**
 * Worker 侧: 记着这把令牌的清单 (本实例内存或同机房边缘) 就直接代取, 一次交回 Hub (一拍); 两处都没记着 (过期) 照两拍先问清单。
 * Hub 没给清单 (出错, 没接入) 就把它的回包原样给调用方; 慢额度后台送回; Hub 交的下一次清单记下, 不给调用方。
 */
export async function agentsViaWorker(hub: HubStub, req: Request, url: URL, headers: Headers, waitUntil: (p: Promise<unknown>) => void, net: typeof fetch = fetch, cache: GwNextCache = nexts, store: GwLateStore = lates, edge: NextEdge | null = null): Promise<Response | null> {
  if (req.method !== GET || url.pathname !== PATH_CTX_AGENTS || req.headers.has(HEADER_UPGRADE)) return null;
  const who = await gwNextWho(req.headers.get("Authorization"));
  const q = url.searchParams;
  const wantQuota = [CTX_AGENTS_QUERY.quota, CTX_AGENTS_QUERY.full, CTX_AGENTS_QUERY.pick].some((k) => q.get(k) === ON);
  const known = who ? await cache.find(who, edge) : null;
  let list: GwFetch[];
  if (known) list = gwNextFetches(known, wantQuota);
  else {
    const ask = new Headers(headers);
    ask.set(HEADER_GW_PLAN, ON);
    const first = await hub.fetch(new Request(req, { headers: ask }));
    if (first.headers.get(HEADER_GW_PLAN) !== ON) return first;
    list = ((await first.json()) as { fetch: GwFetch[] }).fetch;
  }
  const { hits, later } = await gwFetchAll(list, net);
  const post = (head: string, list: unknown[], used?: string) => {
    const h = new Headers(headers);
    h.set(head, ON);
    h.set("Content-Type", "application/json");
    if (used !== undefined) h.set(HEADER_GW_USED, used);
    const prev = head === HEADER_GW_FILL && who ? store.take(who) : [];
    return hub.fetch(new Request(req.url, { method: POST, headers: h, body: JSON.stringify({ hits: list, ...(prev.length ? { later: prev } : {}) }) }));
  };
  // 慢额度先回列表, 取完存着并进这把令牌下一次调用交回 (#23241, 不单独再进一次 Hub); 认不出令牌的照旧单独送回
  // 晚到的单账号补读 (#1808) 不等下一次调用 (人员池可能隔很久才再查, 存着会过期丢掉): 这一批全回来后一次送回
  const keep = (list: GwLater[]) => {
    const fills = list.filter((p) => accountQuotaId(p.url) !== undefined);
    for (const p of list) if (!fills.includes(p)) waitUntil(p.then((hit): unknown => (who ? store.add(who, hit) : post(HEADER_GW_LATER, [hit]))).catch(() => undefined));
    if (fills.length) waitUntil(Promise.all(fills).then((hs) => post(HEADER_GW_LATER, hs)).catch(() => undefined));
  };
  keep(later);
  let res = await post(HEADER_GW_FILL, hits, known?.key);
  // 记着的清单漏了已过期的额度 (#23573): Hub 回补取清单, 补取后连同这次的一起再交一次 (不带 key, Hub 不再回清单)
  if (known && res.headers.get(HEADER_GW_PLAN) === ON) {
    const more = await gwFetchAll(((await res.json()) as { fetch: GwFetch[] }).fetch, net);
    keep(more.later);
    res = await post(HEADER_GW_FILL, [...hits, ...more.hits]);
  }
  const next = parseGwNext(res.headers.get(HEADER_GW_NEXT));
  if (who) waitUntil(cache.save(who, res.ok ? next : null, edge));
  if (!res.headers.has(HEADER_GW_NEXT)) return res;
  const out = new Response(res.body, res);
  out.headers.delete(HEADER_GW_NEXT);
  return out;
}
