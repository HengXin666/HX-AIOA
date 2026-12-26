import { CLOUD_AGENT_TIMEOUT_MS, CTX_AGENTS_QUERY, PATH_CTX_AGENTS, dispatchFailCounts, dispatchPickCore } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import { gwFetchAll, parseGwHits, withGwHits, type GwFetch } from "../cloud-agent/gw-prefetch";
import { GwNextCache, HEADER_GW_NEXT, HEADER_GW_USED, gwNextFetches, gwNextKey, gwNextWho, parseGwNext, type GwNext } from "./agents-next";
import { PREFIX } from "../cloud-agent/service";
import { CODE_NOT_FOUND, ERR_NOT_FOUND, GET, POST } from "../constants";
import type { Core } from "../core";
import { ApiFail, json, readJson } from "../http";
import { HEADER_UPGRADE } from "./constants";
import { failRows } from "./dispatch-fail";
import { agentsCore, QUOTA_MS, QUOTA_TTL_MS, QUOTA_WAIT_MS, quotaMap, quotaSlots, serviceOf } from "./dispatch";
import { laterStale, settleLater, workerLost } from "./quota-later";
import type { GrantPoints } from "./grant-points";
import type { CtxReq } from "./route";

// 人员池的网关等待移出 DO (#1569): 只有 Worker 会加这两个头, 外部带来的在 Worker 剥掉
export const HEADER_GW_PLAN = "X-Aioa-Gw-Plan";
export const HEADER_GW_FILL = "X-Aioa-Gw-Fill";
// Worker 后台取完的慢额度送回
export const HEADER_GW_LATER = "X-Aioa-Gw-Later";
const ON = "1";
const WORKSPACE = "/workspace";
const QUOTA = "/quota";

type AgentsIn = GrantPoints["ctx.dispatch.agents"]["in"];

function agentsInput(c: CtxReq): AgentsIn {
  const q = c.url.searchParams;
  const group = q.get(CTX_AGENTS_QUERY.group)?.trim();
  const platform = q.get(CTX_AGENTS_QUERY.platform)?.trim();
  const pick = q.get(CTX_AGENTS_QUERY.pick) === ON;
  return { grant: c.grant, quota: pick || q.get(CTX_AGENTS_QUERY.quota) === ON, ...(group ? { group } : {}), ...(q.get(CTX_AGENTS_QUERY.full) === ON ? { full: true } : {}), ...(platform ? { platform } : {}) };
}

/** GET /ctx/agents: 人员池, 经切点 ctx.dispatch.agents (带 pick 再过 ctx.dispatch.pick)。 */
export function agents(c: CtxReq): Promise<Response> {
  const input = agentsInput(c);
  const pick = c.url.searchParams.get(CTX_AGENTS_QUERY.pick) === ON;
  return aop.run(c.core, "ctx.dispatch.agents", input, agentsCore(c.core)).then(async (r) => json(pick ? { ...r, ...(await aop.run(c.core, "ctx.dispatch.pick", { grant: c.grant, agents: r.agents }, async (x) => dispatchPickCore(x.agents))), fails: dispatchFailCounts(failRows(c.core, c.grant.uid)) } : r));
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
  for (const gw of await svc.list()) {
    const d = await svc.direct(gw.id);
    ws.push({ url: d.base + PREFIX + WORKSPACE, token: d.token, ms: CLOUD_AGENT_TIMEOUT_MS });
    const slot = slots?.get(gw.id);
    const flying = !!slot?.flight && !laterStale(svc.uid, gw.id, QUOTA_MS, now);
    const until = flying ? now + QUOTA_MS : slot?.map ? slot.at + QUOTA_TTL_MS : 0;
    // 只等列表的等待上限, 慢的在 Worker 后台按原超时取完送回
    if (!workerLost(svc.uid, gw.id, now)) quota.push({ url: d.base + PREFIX + QUOTA, token: d.token, ms: QUOTA_MS, wait: QUOTA_WAIT_MS, gw: gw.id, until });
  }
  return { ws, quota };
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
  let hits = parseGwHits(await readJson(c.req));
  // Worker 按记着的清单代取的 (#1611): 接入或令牌变了就对不上, 这次结果不用, 照原路在 Hub 现取
  const used = c.req.headers.get(HEADER_GW_USED);
  if (used !== null) {
    const p = await planParts(c.core, input);
    if (!p || gwNextKey(p.ws, p.quota) !== used) hits = [];
  }
  const res = await withGwHits(hits, () => agents(c));
  const next = res.ok ? await nextOf(c.core, input).catch(() => null) : null;
  if (next) res.headers.set(HEADER_GW_NEXT, JSON.stringify(next));
  return res;
}

/** Worker 送回慢额度: 交给在等的那份 (解析与报错同自己取), 没人等就先存着。 */
async function agentsLater(c: CtxReq): Promise<Response> {
  const svc = serviceOf(c.core, c.grant);
  for (const hit of parseGwHits(await readJson(c.req))) {
    const gw = hit.gw;
    // Worker 那边出错就不重放它的错, 在 Hub 照原路现取
    const ok = hit.error === undefined;
    if (gw) settleLater(svc.uid, gw, (accounts) => withGwHits(ok ? [hit] : [], () => quotaMap(svc, gw, accounts)), ok);
  }
  return new Response(null, { status: 204 });
}

export type HubStub = { fetch(req: Request): Promise<Response> };

// Worker 实例里按令牌记的下一次清单 (#1611)
const nexts = new GwNextCache();

/**
 * Worker 侧: 记着这把令牌的清单就直接代取, 一次交回 Hub (一拍); 没记着 (实例新起, 过期) 照两拍先问清单。
 * Hub 没给清单 (出错, 没接入) 就把它的回包原样给调用方; 慢额度后台送回; Hub 交的下一次清单记下, 不给调用方。
 */
export async function agentsViaWorker(hub: HubStub, req: Request, url: URL, headers: Headers, waitUntil: (p: Promise<unknown>) => void, net: typeof fetch = fetch, cache: GwNextCache = nexts): Promise<Response | null> {
  if (req.method !== GET || url.pathname !== PATH_CTX_AGENTS || req.headers.has(HEADER_UPGRADE)) return null;
  const who = await gwNextWho(req.headers.get("Authorization"));
  const q = url.searchParams;
  const wantQuota = [CTX_AGENTS_QUERY.quota, CTX_AGENTS_QUERY.full, CTX_AGENTS_QUERY.pick].some((k) => q.get(k) === ON);
  const known = who ? cache.get(who) : null;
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
    return hub.fetch(new Request(req.url, { method: POST, headers: h, body: JSON.stringify({ hits: list }) }));
  };
  // 慢额度先回列表, 取完再送回一次, 期间 Hub 不等
  for (const p of later) waitUntil(p.then((hit) => post(HEADER_GW_LATER, [hit])).catch(() => undefined));
  const res = await post(HEADER_GW_FILL, hits, known?.key);
  const next = parseGwNext(res.headers.get(HEADER_GW_NEXT));
  if (who) cache.set(who, res.ok ? next : null);
  if (!res.headers.has(HEADER_GW_NEXT)) return res;
  const out = new Response(res.body, res);
  out.headers.delete(HEADER_GW_NEXT);
  return out;
}
