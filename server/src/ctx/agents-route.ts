import { CLOUD_AGENT_TIMEOUT_MS, CTX_AGENTS_QUERY, PATH_CTX_AGENTS, dispatchFailCounts, dispatchPickCore } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import { gwFetchAll, parseGwHits, withGwHits, type GwFetch } from "../cloud-agent/gw-prefetch";
import { PREFIX } from "../cloud-agent/service";
import { CODE_NOT_FOUND, ERR_NOT_FOUND, GET, POST } from "../constants";
import type { Core } from "../core";
import { ApiFail, json, readJson } from "../http";
import { HEADER_UPGRADE } from "./constants";
import { failRows } from "./dispatch-fail";
import { agentsCore, QUOTA_TTL_MS, QUOTA_WAIT_MS, quotaSlots, serviceOf } from "./dispatch";
import type { GrantPoints } from "./grant-points";
import type { CtxReq } from "./route";

// 人员池的网关等待移出 DO (#1569): 只有 Worker 会加这两个头, 外部带来的在 Worker 剥掉
export const HEADER_GW_PLAN = "X-Aioa-Gw-Plan";
export const HEADER_GW_FILL = "X-Aioa-Gw-Fill";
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

/** 这次要从网关取的 GET: 每条接入的工作区, 要额度且缓存过期 (也没在取) 的再加整份额度; 不归颁发人或没开插件给空, 照原路走。 */
export async function agentsPlan(core: Core, input: AgentsIn): Promise<GwFetch[]> {
  let svc;
  try {
    svc = serviceOf(core, input.grant);
  } catch {
    return [];
  }
  const slots = quotaSlots.get(svc);
  const now = Date.now();
  const out: GwFetch[] = [];
  for (const gw of await svc.list()) {
    const d = await svc.direct(gw.id);
    out.push({ url: d.base + PREFIX + WORKSPACE, token: d.token, ms: CLOUD_AGENT_TIMEOUT_MS });
    const slot = slots?.get(gw.id);
    const fresh = !!slot?.flight || (!!slot?.map && now - slot.at < QUOTA_TTL_MS);
    if ((input.quota || input.full) && !fresh) out.push({ url: d.base + PREFIX + QUOTA, token: d.token, ms: QUOTA_WAIT_MS, soft: true });
  }
  return out;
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
  if (c.req.headers.get(HEADER_GW_FILL) !== ON) throw new ApiFail(404, CODE_NOT_FOUND, ERR_NOT_FOUND);
  const hits = parseGwHits(await readJson(c.req));
  return withGwHits(hits, () => agents(c));
}

type HubStub = { fetch(req: Request): Promise<Response> };

/** Worker 侧: GET /ctx/agents 分两拍问 Hub, 中间并行代取网关; Hub 没给清单 (出错, 没接入) 就把它的回包原样给调用方。 */
export async function agentsViaWorker(hub: HubStub, req: Request, url: URL, headers: Headers, net: typeof fetch = fetch): Promise<Response | null> {
  if (req.method !== GET || url.pathname !== PATH_CTX_AGENTS || req.headers.has(HEADER_UPGRADE)) return null;
  const ask = new Headers(headers);
  ask.set(HEADER_GW_PLAN, ON);
  const first = await hub.fetch(new Request(req, { headers: ask }));
  if (first.headers.get(HEADER_GW_PLAN) !== ON) return first;
  const plan = (await first.json()) as { fetch: GwFetch[] };
  const hits = await gwFetchAll(plan.fetch, net);
  const fill = new Headers(headers);
  fill.set(HEADER_GW_FILL, ON);
  fill.set("Content-Type", "application/json");
  return hub.fetch(new Request(req.url, { method: POST, headers: fill, body: JSON.stringify({ hits }) }));
}
