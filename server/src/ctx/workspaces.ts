import { CTX_PROVISION_STEPS, CTX_RELAY_FALLBACK_HEADER, CTX_WS_PROMPT_Q, PATH_CTX_WORKSPACES, parseCtxProvision, parseCtxWsCheck, parseCtxWsGrant, type CtxGrant, type CtxProvisionStep, type CtxProvisionStepId, type CtxProvisioned, type CtxWsCheck } from "@hx-aioa/protocol";
import { bearerOf } from "../auth";
import { CODE_BAD_REQUEST, CODE_CONFLICT, CODE_FORBIDDEN, CODE_NOT_FOUND, ERR_NOT_FOUND, GET, POST } from "../constants";
import { ApiFail, json, readJson } from "../http";
import { ERR_PROVISION_PERM, ERR_WS_GRANT_NO_HXOA, errCtxPermMissing } from "./constants";
import { gwCallAll, gwFetchAll, parseGwCalls, parseGwDone, parseGwHits, withGwHits, type GwCall, type GwFetch } from "../cloud-agent/gw-prefetch";
import { agentWorkspaces, agentWorkspacesPrefetch, type GrantPoints } from "./grant-points";
import { aop } from "../aop/run";
import { HEADER_GW_FILL, HEADER_GW_LATER, HEADER_GW_PLAN, type HubStub } from "./agents-route";
import { HEADER_UPGRADE } from "./constants";
import { GW_NEXT_TTL_MS, HEADER_GW_NEXT, gwNextWho } from "./agents-next";
import { seal, unseal } from "../gh/crypto";
import type { CtxReq } from "./route";
import { clearNoWorkspace } from "./dispatch-fail";
import { agentsTouch } from "./agents-touch";
import { pushBots } from "./mention";

// 读各台状态的等待移出 DO (#1590): Worker 交回代取结果走这条内部路径, 外部带来的 fill 头在 Worker 剥掉, 没有就 404
export const PATH_CTX_WORKSPACES_FILL = `${PATH_CTX_WORKSPACES}/fill`;
// fill 的回包带回 Worker 要代做的收回 / 补标 (#1673), Worker 读完剥掉, 不给调用方
export const HEADER_GW_SIDE = "X-Aioa-Gw-Side";
const ON = "1";
const JSON_TYPE = "application/json";

const needRead = (c: CtxReq) => {
  if (!c.grant.perms.includes("read")) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing("read"));
};

/** GET /ctx/workspaces (#749): 要 read; 列表与选机都在切点 agent.workspaces, 外接令牌明文交给切面解出或封存各台的连接令牌。 */
export async function workspaces(c: CtxReq): Promise<Response> {
  needRead(c);
  const prompt = c.url.searchParams.get(CTX_WS_PROMPT_Q)?.trim();
  return json(await agentWorkspaces(c.core, { grant: c.grant, token: bearerOf(c.req), ...(prompt ? { prompt } : {}) }));
}

/** GET 路由: Worker 没记着清单时带 next 头一拍进来 (#23241 第四刀), 照原路列完, 回包头交下次的 /state 清单; 旧 Worker 带 plan 头仍回清单 (部署交替期)。 */
export async function workspacesRoute(c: CtxReq): Promise<Response> {
  if (c.req.headers.get(HEADER_GW_PLAN) !== ON) {
    const res = await workspaces(c);
    if (c.req.headers.get(HEADER_GW_NEXT) === ON && res.ok) res.headers.set(HEADER_GW_NEXT, JSON.stringify((await agentWorkspacesPrefetch(c.core, { grant: c.grant })).fetch));
    return res;
  }
  needRead(c);
  const { fetch: list } = await agentWorkspacesPrefetch(c.core, { grant: c.grant });
  if (!list.length) return workspaces(c);
  const res = json({ fetch: list });
  res.headers.set(HEADER_GW_PLAN, ON);
  return res;
}

/** POST 内部路径: 只认 Worker 带 fill 头交回的代取结果, 在它们的作用域里照原路列工作区; 收回 / 补标记成清单随回包头交 Worker 代做。带 later 头的是代做结果, 只记账。 */
export async function workspacesFill(c: CtxReq): Promise<Response> {
  if (c.req.headers.get(HEADER_GW_LATER) === ON) {
    needRead(c);
    await agentWorkspacesPrefetch(c.core, { grant: c.grant, done: parseGwDone(await readJson(c.req)) });
    return new Response(null, { status: 204 });
  }
  if (c.req.headers.get(HEADER_GW_FILL) !== ON) throw new ApiFail(404, CODE_NOT_FOUND, ERR_NOT_FOUND);
  const hits = parseGwHits(await readJson(c.req));
  const side: GwCall[] = [];
  const res = await withGwHits(hits, () => workspaces(c), side);
  if (side.length) res.headers.set(HEADER_GW_SIDE, JSON.stringify(side));
  // 下一次的清单随回包交 Worker 记着 (#23241), 下次一拍; 清单变了而 Worker 没代取到的, 这里照原路现取
  if (c.req.headers.get(HEADER_GW_NEXT) === ON) res.headers.set(HEADER_GW_NEXT, JSON.stringify((await agentWorkspacesPrefetch(c.core, { grant: c.grant })).fetch));
  return res;
}

// Worker 实例里按 Authorization 摘要记的 /state 清单 (#23241): 记着就一拍直接代取交回, 没记着一拍进 Hub; 清单由 Hub 在回包头里给
// edgeAt: 边缘那份写下的时刻 (没写过没有), 内容没变且还新就不再写
const plans = new Map<string, { list: GwFetch[]; at: number; edgeAt?: number }>();
const PLANS_MAX = 256;
type Plans = typeof plans;

// 清单另记一份同机房边缘缓存 (#2174): 换了 Worker 实例也一拍代取, 不进 Hub 陪等 /state; 只存服务端密钥封的密文, 权限仍在 Hub 的 fill 里判
const PLAN_HOST = "https://ws-plan.aioa.internal/";
const PLAN_TTL_S = GW_NEXT_TTL_MS / 1000;
// 两处都没记着进 Hub 时的回落原因, 计量里单列
export const WS_PLAN_MISS = "ws_plan_miss";
export type PlanEdge = { store: Pick<Cache, "match" | "put" | "delete">; secret: string };

/** 有密钥且运行时有 caches 才用边缘; 否则 null 照只记内存。 */
export function planEdge(secret: string | undefined, store?: PlanEdge["store"] | null): PlanEdge | null {
  const s = store === undefined ? (typeof caches === "undefined" ? null : (caches as unknown as { default: Cache }).default) : store;
  return secret && s ? { store: s, secret } : null;
}

function parsePlan(raw: string | null): GwFetch[] | null {
  try {
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    return Array.isArray(v) && v.length && v.every((f) => !!f && typeof f.url === "string" && typeof f.token === "string" && typeof f.ms === "number") ? (v as GwFetch[]) : null;
  } catch {
    return null;
  }
}

// 密钥带上摘要: 别的令牌那条密文换过来也解不开
const planKey = (edge: PlanEdge, who: string) => `${edge.secret}\nws-plan\n${who}`;

async function edgeGet(edge: PlanEdge, who: string, now: number): Promise<{ list: GwFetch[]; at: number } | null> {
  const res = await edge.store.match(PLAN_HOST + who).catch(() => undefined);
  const v = (await res?.json().catch(() => null)) as { at?: unknown; sealed?: unknown } | null | undefined;
  if (!v || typeof v.at !== "number" || now - v.at > GW_NEXT_TTL_MS || typeof v.sealed !== "string") return null;
  const list = parsePlan(await unseal(planKey(edge, who), v.sealed).catch(() => null));
  return list ? { list, at: v.at } : null;
}

async function edgeSet(edge: PlanEdge, who: string, list: GwFetch[] | null, now: number): Promise<void> {
  if (!list) return void (await edge.store.delete(PLAN_HOST + who).catch(() => false));
  const body = JSON.stringify({ at: now, sealed: await seal(planKey(edge, who), JSON.stringify(list)) });
  await edge.store.put(PLAN_HOST + who, new Response(body, { headers: { "Cache-Control": `max-age=${PLAN_TTL_S}` } })).catch(() => undefined);
}

/** Hub 回包头交来的下一次清单记进内存; 有边缘时内容变了或那份过半寿命才同写边缘; 空或回包不成功两处都删。 */
async function remember(cache: Plans, who: string | null, raw: string | null, now: number, edge: PlanEdge | null): Promise<void> {
  if (!who) return;
  const list = parsePlan(raw);
  const prev = cache.get(who);
  if (!list) cache.delete(who);
  if (!list) return void (edge && (await edgeSet(edge, who, null, now)));
  if (cache.size >= PLANS_MAX && !cache.has(who)) cache.delete(cache.keys().next().value as string);
  const keep = !!edge && prev?.edgeAt !== undefined && now - prev.edgeAt < GW_NEXT_TTL_MS / 2 && JSON.stringify(prev.list) === JSON.stringify(list);
  if (edge && !keep) await edgeSet(edge, who, list, now);
  cache.set(who, { list, at: now, ...(keep ? { edgeAt: prev!.edgeAt } : edge ? { edgeAt: now } : {}) });
}

/** 先看本实例内存, 没有再看边缘 (命中顺手记进内存)。 */
async function knownPlan(cache: Plans, who: string | null, now: number, edge: PlanEdge | null): Promise<GwFetch[] | null> {
  if (!who) return null;
  const hit = cache.get(who);
  if (hit && now - hit.at <= GW_NEXT_TTL_MS) return hit.list;
  const got = edge ? await edgeGet(edge, who, now) : null;
  if (!got) return null;
  cache.set(who, { list: got.list, at: got.at, edgeAt: got.at });
  return got.list;
}

/** Worker 侧: 记着清单 (本实例内存或同机房边缘) 就一拍代取, 没记着照原路一拍进 Hub; 自己等各台 /state, 再把原文交回内部路径; 回包带的代做清单在后台做完送回, 下一次的清单记下 (不给调用方); 不是这个接口或清单空时原样回 Hub 的答复。 */
export async function workspacesViaWorker(hub: HubStub, req: Request, url: URL, headers: Headers, net: typeof fetch = fetch, waitUntil: (p: Promise<unknown>) => void = () => undefined, cache = plans, now = Date.now(), edge: PlanEdge | null = null): Promise<Response | null> {
  if (req.method !== GET || url.pathname !== PATH_CTX_WORKSPACES || req.headers.has(HEADER_UPGRADE)) return null;
  const who = await gwNextWho(req.headers.get("Authorization"));
  const known = await knownPlan(cache, who, now, edge);
  // 没记着清单也只一拍 (#23241 第四刀): 照原路 GET, 在 Hub 里等各台 /state, 回包头带下次的清单, 记下并剥掉; 不再先问清单再交回
  if (!known) {
    const ask = new Headers(headers);
    if (who) ask.set(HEADER_GW_NEXT, ON);
    ask.set(CTX_RELAY_FALLBACK_HEADER, WS_PLAN_MISS);
    const res = await hub.fetch(new Request(req, { headers: ask }));
    await remember(cache, who, res.ok ? res.headers.get(HEADER_GW_NEXT) : null, now, edge);
    if (!res.headers.has(HEADER_GW_NEXT)) return res;
    const out = new Response(res.body, res);
    out.headers.delete(HEADER_GW_NEXT);
    return out;
  }
  const list: GwFetch[] = known;
  const { hits } = await gwFetchAll(list, net);
  const to = new URL(url);
  to.pathname = PATH_CTX_WORKSPACES_FILL;
  const post = (head: string, body: unknown) => {
    const h = new Headers(headers);
    h.set(head, ON);
    if (head === HEADER_GW_FILL && who) h.set(HEADER_GW_NEXT, ON);
    h.set("Content-Type", JSON_TYPE);
    return hub.fetch(new Request(to, { method: POST, headers: h, body: JSON.stringify(body) }));
  };
  const res = await post(HEADER_GW_FILL, { hits });
  await remember(cache, who, res.ok ? res.headers.get(HEADER_GW_NEXT) : null, now, edge);
  const calls = parseGwCalls(res.headers.get(HEADER_GW_SIDE));
  if (calls.length) waitUntil(gwCallAll(calls, net).then((done) => post(HEADER_GW_LATER, { done })).catch(() => undefined));
  if (!res.headers.has(HEADER_GW_SIDE) && !res.headers.has(HEADER_GW_NEXT)) return res;
  const out = new Response(res.body, res);
  out.headers.delete(HEADER_GW_SIDE);
  out.headers.delete(HEADER_GW_NEXT);
  return out;
}

// 没有切面给的项: 工作区与登录是没启用 hxoa, GitHub 只在给了仓库时要, 项目映射只在点名项目时要
const MISSING: Record<CtxProvisionStepId, string> = {
  workspace: "接入人没启用 hxoa 插件, 开不了工作区",
  grant: "工作区没开成, 没有直授",
  mapping: "工作区没开成, 没并进项目映射",
  github: "接入人没启用 GitHub 授权插件, 仓库没放行",
  login: "工作区没开成, 没有登录",
};

/** 补齐五项并按固定顺序排: 不需要的项记成跳过, 该有却没有的记成未配。 */
export function provisionSteps(out: CtxProvisioned, need: { repo: boolean; project: boolean; drop?: boolean }): CtxProvisionStep[] {
  return CTX_PROVISION_STEPS.map((id) => {
    const got = out.steps.find((s) => s.id === id);
    if (got) return got;
    // 清理 (#1327) 时没切面回的项就是没有要清的
    if (need.drop) return { id, ok: true, skipped: true, note: "没有要清的" };
    if ((id === "github" && !need.repo) || (id === "mapping" && !need.project)) return { id, ok: true, skipped: true, note: id === "github" ? "没给仓库, 不用放行" : "没点名项目, 不并映射" };
    return { id, ok: false, note: MISSING[id] };
  });
}

type PointIn<P extends keyof GrantPoints> = GrantPoints[P]["in"];

/** 切点 agent.workspace.provision (#1212): core 不开通任何东西, 只回请求的名字; 缺的项由调用方补成未配。 */
export const provisionWorkspace = (core: CtxReq["core"], x: PointIn<"agent.workspace.provision">) => aop.run(core, "agent.workspace.provision", x, async (y) => ({ name: y.req.name, steps: [] }));

/** 切点 agent.workspace.grant (#1726): core 不认识工作区, 409; hxoa 切面按直授表转授。 */
export const grantWorkspace = (core: CtxReq["core"], x: PointIn<"agent.workspace.grant">) =>
  aop.run(core, "agent.workspace.grant", x, async () => {
    throw new ApiFail(409, CODE_CONFLICT, ERR_WS_GRANT_NO_HXOA);
  });

/** 切点 agent.grant.handover (#1899): 自动换人与取消重开换令牌时调; core 不搬任何东西, hxoa 切面把直授搬给新令牌。 */
export const handoverGrant = (core: CtxReq["core"], x: PointIn<"agent.grant.handover">) => aop.run(core, "agent.grant.handover", x, async () => ({ carried: [] as string[] }));

/** POST /ctx/workspaces (#1212): 要 provision; 开通与核验都在切点 agent.workspace.provision, 这里只校验入参与补齐结果。 */
export async function provision(c: CtxReq): Promise<Response> {
  if (!c.grant.perms.includes("provision")) throw new ApiFail(403, CODE_FORBIDDEN, ERR_PROVISION_PERM);
  const req = parseCtxProvision(await readJson(c.req));
  if (typeof req === "string") throw new ApiFail(400, CODE_BAD_REQUEST, req);
  const out = await provisionWorkspace(c.core, { grant: c.grant, token: bearerOf(c.req), req, base: c.url.origin });
  return json({ ...out, steps: provisionSteps(out, { repo: !!req.repo, project: !!req.project, ...(req.drop ? { drop: true } : {}) }) } satisfies CtxProvisioned);
}

/** POST /ctx/workspaces/grant (#1726): 要 provision (同开通, 接入人亲手给的调度权限); 转授在切点 agent.workspace.grant, 这里只校验入参。 */
export async function grantWs(c: CtxReq): Promise<Response> {
  if (!c.grant.perms.includes("provision")) throw new ApiFail(403, CODE_FORBIDDEN, ERR_PROVISION_PERM);
  const req = parseCtxWsGrant(await readJson(c.req));
  if (typeof req === "string") throw new ApiFail(400, CODE_BAD_REQUEST, req);
  return json(await grantWorkspace(c.core, { grant: c.grant, token: bearerOf(c.req), req }));
}

/**
 * 切点 agent.workspace.check (#2024): Agent 报到后自检的结果记进它自己的令牌 (wsCheck), 能不能干活的判据 wsBlockOf 先看它;
 * 过了就清掉这人以前因回复字眼记的 "工作区没开" (#27878 误判覆盖)。core 只写这把令牌, 不碰别人的。
 */
export const checkWorkspace = (core: CtxReq["core"], x: PointIn<"agent.workspace.check">) =>
  aop.run(core, "agent.workspace.check", x, async (y) => {
    const g = core.ctx.store.grant(y.grant.id);
    if (!g) throw new ApiFail(404, CODE_NOT_FOUND, ERR_NOT_FOUND);
    const next: CtxGrant = { ...g, wsCheck: y.check };
    core.ctx.store.update(next);
    if (y.check.ok && g.target) clearNoWorkspace(core, g.uid, g.target.gateway, g.target.agentId);
    agentsTouch();
    pushBots(core, [next]);
    return { grant: next };
  });

/** POST /ctx/workspaces/check (#2024): 要 read (每把令牌都能报自己的), 只改调用者这把令牌。 */
export async function checkWs(c: CtxReq): Promise<Response> {
  needRead(c);
  const req = parseCtxWsCheck(await readJson(c.req));
  if (typeof req === "string") throw new ApiFail(400, CODE_BAD_REQUEST, req);
  const check: CtxWsCheck = { ...req, at: Date.now() };
  await checkWorkspace(c.core, { grant: c.grant, check });
  return json({ check });
}
