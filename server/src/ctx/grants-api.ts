import { handoffRetire } from "./handoff-vps";
import {
  CLI_VERSION,
  agentAdapterOf,
  type AgentAdapter,
  CONNECT_PARTS_PROMPT,
  MAX_AGENT_TASK,
  connectRoute,
  CTX_MENTION_DEFAULT,
  MAPPING_TOKEN_EXPIRES,
  ctxAgentMode,
  ctxHearsMention,
  type CtxMentionMode,
  CTX_MATCH_KINDS,
  CTX_PERMS,
  CTX_PRODUCT_DEFAULT,
  CTX_RULE_ACTIONS,
  CTX_SETTING_TTL,
  CTX_TOKEN_PREFIX,
  CTX_TRIGGERS,
  CTX_TTL_DEFAULT_DAYS,
  CTX_TTL_MAX_DAYS,
  PATH_CTX_FILTER,
  PATH_CTX_FILTERS,
  PATH_CTX_GRANT,
  PATH_CTX_GRANTS,
  PATH_CTX_GRANT_RESET,
  type CtxGrantReset,
  agentSetupLine,
  agentSetupUrl,
  ctxRuleProblem,
  AGENT_NAME_EMPTY,
  AGENT_NAME_TAKEN,
  agentBaseName,
  agentNameError,
  agentNameTaken,
  defaultAgentName,
  isFamilyProduct,
  tokenKindOf,
  productName,
  tokenPrompt,
  type CtxFilter,
  type CtxGrant,
  type CtxGrantIssued,
  type CtxPerm,
  type AgentProduct,
  type CtxRuleDraft,
  type CtxScope,
  type CtxTrigger,
  type TokenAgentKind,
  type AgentKind,
  type AgentKindInfo,
  type PromptId,
  type HandoffCause,
} from "@hx-aioa/protocol";
import { CLI_INSTALL } from "../agent-prompt";
import { mintSecret } from "../auth";
import { baseOf } from "../api-chats";
import { CURRENT_SESSION, initOrigin } from "./bridge-init";
import { CODE_CONFLICT, CODE_FORBIDDEN, CODE_NOT_FOUND, DELETE, GET, POST, PUT } from "../constants";
import { ROOM, type Core, type ReqCtx, type Route, route } from "../core";
import { ApiFail, json } from "../http";
import { bad, body, idParam, uidOf } from "../projects/access";
import { agentBook, DEFAULT_BOOK, say, sayPart, type PromptBook } from "../prompts/book";
import { sayConnect, tidy } from "../prompts/connect";
import { checkTarget, issuerSeesScope, scopeArg, scopeText } from "./access";
import { gwJobQueued } from "../cloud-agent/gw-prefetch";
import { adapterFor, grantLogins, grantMode, grantScope, issueGrant, revokeGrant, deliverConnect, deliverFail, resetBridge } from "./grant-points";
import type { GrantReq } from "./store";
import { handoffForPrompt } from "./register";
import { CTX_MENTION_ROUTES, agentKinds, mentionArg, roomNames, scopeNames } from "./mention";
import { kindPermsOk } from "../perm";
import { CTX_RELEASE_ROUTES } from "./topic-release";
import { DAY_MS, ERR_CTX_FILTER, ERR_CTX_FILTER_BAD, ERR_CTX_FILTER_USED, ERR_CTX_KIND, ERR_CTX_NAME_TAKEN, ERR_CTX_NO_OWNER, ERR_CTX_NO_WORKSPACE, ERR_CTX_PERMS, ERR_CTX_PRODUCT, ERR_CTX_SCOPE, ERR_CTX_WORKSPACE, ERR_CTX_TASK, ERR_CTX_RESET_BRIDGE, ERR_CTX_RESET_OWNER } from "./constants";

const ID_MAX = 64;
const DELIVER_PROMPT: PromptId = "agent-connect-deliver";
const KB_GUIDE_PROMPT: PromptId = "agent-kb-guide";
const ON = "1";
const conflict = (t: string) => new ApiFail(409, CODE_CONFLICT, t);
const notFound = (t: string) => new ApiFail(404, CODE_NOT_FOUND, t);
const isStrList = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
const subset = <T extends string>(v: unknown, all: readonly T[]): v is T[] => isStrList(v) && v.length > 0 && v.every((x) => (all as readonly string[]).includes(x));


// workspace: 经工作区映射接入时切点 agent.grant.login 给的登录段 (#612), 拼在 ctx 登录之后; vars: 按令牌现算的其余说明变量 (有效期, 谁能 @ 等, #657); task: 主人在面板写的任务原话 (#693)
export type PromptArgs = { base: string; name: string; token: string; perms: readonly CtxPerm[]; scope: string; kind: TokenAgentKind; product?: AgentProduct; workspace?: string; vars?: Record<string, string>; task?: string };

/** 网页指引正文 (#534): 用户触发的云 Agent 一份, 本地 Agent 按产品取 (#413), 没有专用写法的产品走通用的 ctx-grant (connect-parts 拼的骨架, #693); 两种都带上主人点的产品名 (#571) 与任务原话。 */
export function promptOf({ base, name, token, perms, scope, kind, product = CTX_PRODUCT_DEFAULT, workspace = "", vars = {}, task = "" }: PromptArgs, book: PromptBook = DEFAULT_BOOK): string {
  const on = (p: CtxPerm) => (perms.includes(p) ? ON : "");
  // 知识库与引用规矩 (#972 剩余片): 网页指引与桥接接入说明, 工作区初始化同口径, 能读群才给; 正文是提示词 agent-kb-guide, 各模板末尾 {{#if kbGuide}} 一段 (主人改过的旧模板不加)
  const kbGuide = perms.includes("read") ? say(book, KB_GUIDE_PROMPT) : "";
  return sayConnect(book, tokenPrompt(kind, product), connectRoute(kind), { name, base, token, scope, cliVersion: CLI_VERSION, install: CLI_INSTALL, listen: on("listen"), send: on("send"), read: on("read"), product: productName(kind, product), workspace, task: task.trim(), kbGuide, ...vars });
}

/** 任务原话 (#693): 去首尾空白, 超长截到 MAX_AGENT_TASK; 没写为 undefined。 */
function taskArg(v: unknown): string | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "string") throw bad(ERR_CTX_TASK);
  return v.trim().slice(0, MAX_AGENT_TASK) || undefined;
}

// 写给 Agent 读: 谁的 @ 会送到它 (#657)
const MENTION_WHO: Record<CtxMentionMode, string> = { self: "只有我", all: "群里任何人", list: "我指定的成员" };
const expiresText = (at: number): string => (at >= MAPPING_TOKEN_EXPIRES ? "" : `${new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC`);

// 按令牌算的说明变量 (#657): 有效期, 谁能 @, 主人交代事情走网关还是手动对话, 回复会不会被转进群
// adapter: 这把令牌产品的适配器 (#1167, 切点 agent.adapter.resolve); 不给用协议内置的
export function grantVars(g: CtxGrant, workspace: boolean, adapter: AgentAdapter = agentAdapterOf(g.product)): Record<string, string> {
  const manual = workspace && adapter.manualSession(g.target);
  const gateway = workspace && !manual && !!g.target;
  return {
    expires: expiresText(g.expires),
    mention: MENTION_WHO[(g.mention ?? CTX_MENTION_DEFAULT).mode],
    gateway: gateway ? ON : "",
    manual: manual ? ON : "",
    archive: gateway && g.archive !== false ? ON : "",
    bridge: ctxAgentMode(g) === "bridge" ? ON : "",
  };
}

function workspaceArg(v: unknown): boolean {
  if (v === undefined || v === false) return false;
  if (v === true) return true;
  throw bad(ERR_CTX_WORKSPACE);
}

type Kinds = Record<AgentKind, AgentKindInfo>;
// 拿外接令牌的种类: 切点 agent.kinds 的结果里凭据是 token 的 (core 同协议 TOKEN_AGENT_KINDS)
const tokenKindIn = (kinds: Kinds, v: unknown): v is TokenAgentKind => typeof v === "string" && Object.hasOwn(kinds, v) && kinds[v as AgentKind].credential === "token";

// 种类 (#586): 没给时由产品推导 (只在一张清单里的产品), 认不出拒收, 不兜底成本地 Agent; 给了与产品不符的由 productArg 拒收
function kindArg(kinds: Kinds, kind: unknown, product: unknown): TokenAgentKind {
  const k = kind === undefined ? tokenKindOf(undefined, product) : tokenKindIn(kinds, kind) ? kind : undefined;
  if (!k) throw bad(ERR_CTX_KIND);
  return k;
}

function nameArg(v: unknown): string {
  const err = typeof v === "string" ? agentNameError(v) : AGENT_NAME_EMPTY;
  if (err) throw bad(err);
  return (v as string).trim();
}

// 本地 Agent 按 CTX_PRODUCTS 认, 用户触发的云 Agent 按 CLOUD_PRODUCTS 认 (#571)
function productArg(kinds: Kinds, kind: TokenAgentKind, v: unknown): AgentProduct | undefined {
  if (v === undefined) return undefined;
  const family = kinds[kind]?.family;
  if (!family || !isFamilyProduct(family, v)) throw bad(ERR_CTX_PRODUCT);
  return v;
}

/** 有效期: 本地 Agent 与用户触发的云 Agent 统一按请求或设置 ctxTtlDays 的天数 (默认 90); 定时巡群用群密钥, 长期有效。 */
async function ttlOf(c: Site, kind: TokenAgentKind, ask: unknown): Promise<number> {
  const setting = Number((await c.core.config.settings())[CTX_SETTING_TTL]);
  const fallback = Number.isFinite(setting) && setting > 0 ? setting : CTX_TTL_DEFAULT_DAYS;
  const want = typeof ask === "number" && ask > 0 ? ask : fallback;
  return Math.min(Math.max(1, Math.floor(want)), CTX_TTL_MAX_DAYS) * DAY_MS;
}

const scopeKey = (s: CtxScope): string => (s.kind === "room" ? `r:${s.channel}` : s.id);
/** 名字要避开谁: mine 是范围令牌在同一范围我还没过期的令牌, 先判, 回 ERR_CTX_NAME_TAKEN (群令牌已在 rooms 里); rooms 是令牌将要读的每个群里的所有 Agent (含别人接入的, #593), 回 AGENT_NAME_TAKEN。 */
function namePeers(c: Site, uid: string, scope: CtxScope, now: number): { rooms: string[]; mine: string[] } {
  if (scope.kind === "room") return { rooms: roomNames(c.core, scope.channel, now), mine: [] };
  return { rooms: scopeNames(c.core, uid, scope, now), mine: c.core.ctx.store.grants(uid).filter((g) => g.expires > now && scopeKey(g.scope) === scopeKey(scope)).map((g) => g.name) };
}

const issue = async (c: ReqCtx): Promise<Response> => json(await issueAs(c, uidOf(c), await body(c)));

// 颁发与代发只用到 core 与请求地址: 账号接口与外接令牌的桥接调度 (#893) 共用
export type Site = { core: Core; url: URL };

/** 以 uid 的名义颁发 (#893 调度经桥接也走这里): 校验, 落库, 选了网关账号就代发接入说明。 */
export async function issueAs(c: Site, uid: string, b: Record<string, unknown>): Promise<CtxGrantIssued> {
  // 只有 AUTH_TOKEN 没有主人账号时 uid 是占位, 令牌认证要查账号, 发了必是 401
  if (!c.core.users.get(uid)) throw conflict(ERR_CTX_NO_OWNER);
  const scope = scopeArg(b.scope);
  if (!issuerSeesScope(c.core, uid, scope)) throw new ApiFail(403, CODE_FORBIDDEN, ERR_CTX_SCOPE);
  // 议题范围 (#844): 议题要在这个群
  if (scope.kind === "room" && scope.topic && c.core.chats.topics.get(scope.topic)?.room !== scope.channel) throw bad(ERR_CTX_SCOPE);
  // 种类与产品校验只经切点 agent.kinds (#1168 第 3 块, H1 H24); 范围不是群时 channel 为空
  const { kinds } = await agentKinds(c.core, uid, scope.kind === "room" ? scope.channel : "");
  const kind = kindArg(kinds, b.kind, b.product);
  const named = b.name === undefined ? undefined : nameArg(b.name);
  if (!subset<CtxPerm>(b.perms, CTX_PERMS) || !kindPermsOk(c.core, uid, kind, b.perms)) throw bad(ERR_CTX_PERMS);
  const workspace = workspaceArg(b.workspace);
  const triggers = b.triggers === undefined ? undefined : subset<CtxTrigger>(b.triggers, CTX_TRIGGERS) ? b.triggers : null;
  if (triggers === null) throw bad("triggers 只能是 mention");
  const product = productArg(kinds, kind, b.product);
  const target = await checkTarget(c.core, uid, kind, b.target);
  const task = taskArg(b.task);
  // 权限收窄走切点 agent.grant.scope (#635): core: Hark 只留读与发 (归档), 谁能 @ 只有我; 插件可改
  const asked = b.mention === undefined ? undefined : mentionArg(c.core, b.mention);
  const { perms, mention } = await grantScope(c.core, { uid, kind, ...(product ? { product } : {}), perms: b.perms, ...(asked ? { mention: asked } : {}), workspace, ...(target ? { target } : {}) });
  if (!perms.length) throw bad(ERR_CTX_PERMS);
  const filter = typeof b.filter === "string" && b.filter ? b.filter : undefined;
  if (filter && !c.core.ctx.store.filter(uid, filter)) throw bad(ERR_CTX_FILTER);
  const ttlMs = await ttlOf(c, kind, b.ttlDays);
  const minted = await mintSecret(CTX_TOKEN_PREFIX);
  // 接入弹窗预填名称 (#586); 从判重名到落库不能有 await, 否则同名请求并发时都能通过 (#592)
  const now = Date.now();
  const { rooms, mine } = namePeers(c, uid, scope, now);
  const name = named ?? defaultAgentName(agentBaseName(kind, product), [...rooms, ...mine]);
  if (agentNameTaken(name, mine)) throw conflict(ERR_CTX_NAME_TAKEN);
  if (agentNameTaken(name, rooms)) throw conflict(AGENT_NAME_TAKEN);
  const req: GrantReq = { kind, name, scope, perms, ttlMs, ...(triggers ? { triggers } : {}), ...(filter ? { filter } : {}), ...(mention ? { mention } : {}), ...(product ? { product } : {}), ...(target ? { target } : {}), ...(task ? { task } : {}) };
  // 判重名到这里同步走完; 切面在 core: 落库后才会 await (建 hxoa 令牌), 不影响 #592
  // 一次颁发 (#1626): 建 hxoa 令牌标工作区与代发后记对话只改内存, 末了每把写一次行
  return c.core.ctx.store.batchGrants(async () => {
    const out = await issueGrant(c.core, { uid, req, minted, now, workspace });
    // 要了工作区却没接上 (#926): 不整单失败, 授权照发只接消息; 切面给了逐项结果用它, 没有切面 (没启用 hxoa) 记整项跳过
    const report = out.workspaceReport ?? (workspace && !out.workspace ? [{ name: "工作区", state: "skipped" as const, reason: ERR_CTX_NO_WORKSPACE }] : undefined);
    const url = agentSetupUrl(baseOf(c.url), out.token);
    const prompt = agentSetupLine(url);
    // 经网关代发的不是给主人复制的那句, 是主人口吻的一段: 两样持久工具怎么接好并记住, 令牌直接给, 不附链接 (#659)
    const grant = target ? await deliver(c, out.grant, await deliverText(c, out.grant, out.token)) : out.grant;
    return { grant, token: out.token, prompt, ...(out.workspace ? { workspace: out.workspace } : {}), ...(target ? { delivered: true } : {}), ...(report?.length ? { workspaceReport: report } : {}) };
  });
}

/** 代发的接入说明 (#659): 工作区的登录变量来自切点 agent.grant.login (hxoa 插件给 hxoaBase / hxoaToken), 归档照令牌现算。 */
// handoffOf (#2153): 替换时影子令牌代原授权接手, 交接包与续接摘要按原授权取
export async function deliverText(c: Site, g: CtxGrant, token: string, cause: HandoffCause = "connect", handoffOf: CtxGrant = g): Promise<string> {
  initOrigin.base = baseOf(c.url);
  const { logins, vars = {} } = await grantLogins(c.core, g, token);
  const workspace = logins.length > 0;
  const roomId = g.scope.kind === "room" ? g.scope.channel : "";
  // 照令牌实际行为写 (#661): 收 @ 才写怎么收, 别人的 @ 也送到时不写 "别人不会派活", 经网关派 issue 才写会转来, 归档照令牌现算
  const gv = grantVars(g, workspace, await adapterFor(c.core, g.product));
  const listen = g.perms.includes("listen") && g.triggers.includes("mention");
  const others = ctxHearsMention(g) && (g.mention ?? CTX_MENTION_DEFAULT).mode !== "self";
  const book = agentBook(c.core.prompts, g); // 按厂商取 (#2049)
  const taskPart = g.task ? sayPart(book, CONNECT_PARTS_PROMPT, "task", { task: g.task }) : "";
  // 交接包 (#877, 切点 agent.handoff.inject): 新开对话的接入语里带一次, 不进桥接转发 (第 4 节第 9 条)
  const handoff = await handoffForPrompt(c.core, handoffOf, cause);
  // 知识库与引用规矩 (#972): 能读群的才给 (没有 read 查不了 hxaioa ctx kb); 桥接 (dispatch-bridge) 与自动接入, 重置都经这里
  const kbGuide = g.perms.includes("read") ? say(book, KB_GUIDE_PROMPT) : "";
  return tidy(say(book, DELIVER_PROMPT, { ...vars, handoff, name: g.name, base: baseOf(c.url), scope: scopeText(c.core, g.scope), token, install: CLI_INSTALL, roomId, workspace: workspace ? ON : "", listen: listen ? ON : "", others: others ? ON : "", mention: gv.mention ?? "", gateway: gv.gateway ?? "", archive: gv.archive ?? "", bridge: gv.bridge ?? "", taskPart, kbGuide }));
}

/** 选了网关账号 (#645): 接入说明由服务端经网关发过去, 对话记进授权目标; 送不到就收回刚发的令牌, 不留半条。 */
export async function deliver(c: Site, g: CtxGrant, prompt: string): Promise<CtxGrant> {
  try {
    const at = await deliverConnect(c.core, { uid: g.uid, name: g.name, target: g.target!, prompt, grant: g });
    // 交给 Worker 投了 (#1681): 投完再记送达, 送不到也由那一拍收回
    if (gwJobQueued()) return { ...g, target: { ...g.target!, ...at } };
    // 接入说明送到的对话收过初始化 (#2061)
    const { stale: _s, told: _t, ...rest } = g, anchor = at.projectId ?? CURRENT_SESSION; // #2107 接入说明送到的对话是 anchor, 群范围桥接的活只进它
    const next: CtxGrant = { ...rest, target: { ...g.target!, ...at }, delivered: Date.now(), inits: [anchor], anchor };
    c.core.ctx.store.update(next);
    return next;
  } catch (e) {
    await revokeGrant(c.core, g, "revoke").catch(() => undefined);
    throw deliverFail(e);
  }
}

/** 桥接重置 (#811, 切点 agent.bridge.reset): 只有接入人; core 要是桥接且记了网关账号, 现铸新令牌渲染接入语, 发到同一账号的新对话, 送到才换令牌与对话并清每群对话; 送不到什么都不改, 502。 */
async function reset(c: ReqCtx): Promise<Response> {
  const uid = uidOf(c);
  const g = c.core.ctx.store.grant(idParam(c));
  if (!g) throw notFound("外接令牌不存在");
  if (g.uid !== uid) throw new ApiFail(403, CODE_FORBIDDEN, ERR_CTX_RESET_OWNER);
  const out = await resetBridge(c.core, { grant: g, by: uid, base: baseOf(c.url), now: Date.now() }, (x) => resetCore(c, x.grant, x.now));
  return json(out satisfies CtxGrantReset);
}

/** 重置的 core: 网页重置与 @ 时自动重接 (#2415, relink.ts) 共用; c 只要 core 与服务地址。 */
export async function resetCore(c: Site, g: CtxGrant, now: number): Promise<{ grant: CtxGrant }> {
  const { mode } = await grantMode(c.core, g);
  if (mode !== "bridge" || !g.target?.accountId) throw conflict(ERR_CTX_RESET_BRIDGE);
  const { projectId: _old, ...target } = g.target;
  const minted = await mintSecret(CTX_TOKEN_PREFIX);
  let at: { accountId?: string; projectId?: string };
  try {
    at = await deliverConnect(c.core, { uid: g.uid, name: g.name, target, prompt: await deliverText(c, g, minted.secret, "reset"), grant: g });
  } catch (e) {
    throw deliverFail(e);
  }
  // 重置后旧对话不再收活 (#811), 收过初始化的只有新对话 (#2061)
  const { stale: _s, told: _t, ...rest } = g, anchor = at.projectId ?? CURRENT_SESSION;
  const next: CtxGrant = { ...rest, target: { ...target, ...at }, delivered: now, inits: [anchor], anchor };
  c.core.ctx.store.rekey(next, minted.hash);
  // 重置换了令牌: 交接包 VPS 那份标死, 旧令牌 Worker 当场不认, 新令牌第一次照原路进 Hub 再写 (#23241)
  await handoffRetire(c.core, g.id);
  return { grant: next };
}

function list(c: ReqCtx): Response {
  return json({ grants: c.core.ctx.store.grants(uidOf(c)).filter((g) => !g.shadowOf) }); // 替换中的影子令牌 (#2153) 不进令牌页
}

/** 令牌页吊销: 走吊销切点, 关联的 hxoa 连接令牌一起收回; pending 时代码权限等 hxoad 在线补删。 */
async function revoke(c: ReqCtx): Promise<Response> {
  const g = c.core.ctx.store.grant(idParam(c));
  if (!g || g.uid !== uidOf(c)) throw notFound("外接令牌不存在");
  const r = await revokeGrant(c.core, g, "revoke");
  return json({ ok: true, ...(r.pending ? { pending: true } : {}) });
}

const optStr = (v: unknown) => v === undefined || typeof v === "string";
const optList = (v: unknown, all?: readonly string[]) => v === undefined || (isStrList(v) && (!all || v.every((x) => all.includes(x))));

function ruleShaped(r: unknown): r is CtxRuleDraft {
  if (typeof r !== "object" || r === null) return false;
  const o = r as Record<string, unknown>;
  const w = o.when as Record<string, unknown> | null;
  if (typeof w !== "object" || w === null || !optList(w.from) || !optList(w.rooms) || !optList(w.kinds, CTX_MATCH_KINDS) || !optStr(w.text)) return false;
  if (!CTX_RULE_ACTIONS.includes(o.do as CtxRuleDraft["do"]) || !optStr(o.with)) return false;
  return (o.do !== "redact" || typeof o.pattern === "string") && (o.do !== "alias" || typeof o.as === "string");
}

// 没有命中条件的规则会改掉每一条消息, 写入时就拒绝 (#398)
function filterArg(v: Record<string, unknown>, id: string): CtxFilter {
  if (v.id !== id || typeof v.name !== "string" || v.v !== 1 || !Array.isArray(v.rules)) throw bad(ERR_CTX_FILTER_BAD);
  v.rules.forEach((r: unknown, i) => {
    if (!ruleShaped(r)) throw bad(ERR_CTX_FILTER_BAD);
    const p = ctxRuleProblem(r);
    if (p) throw bad(`${ERR_CTX_FILTER_BAD}: 规则 ${i + 1} ${p}`);
  });
  return v as unknown as CtxFilter;
}

async function putFilter(c: ReqCtx): Promise<Response> {
  const uid = uidOf(c);
  const id = idParam(c);
  if (!id || id.length > ID_MAX) throw bad(ERR_CTX_FILTER_BAD);
  const f = filterArg(await body(c), id);
  c.core.ctx.store.saveFilter(uid, f);
  return json({ filter: f });
}

function delFilter(c: ReqCtx): Response {
  const uid = uidOf(c);
  const id = idParam(c);
  if (c.core.ctx.store.grants(uid).some((g) => g.filter === id)) throw conflict(ERR_CTX_FILTER_USED);
  if (!c.core.ctx.store.deleteFilter(uid, id)) throw notFound(ERR_CTX_FILTER);
  return json({ ok: true });
}

export const CTX_GRANT_ROUTES: Route[] = [
  route(GET, PATH_CTX_GRANTS, ROOM, list),
  route(POST, PATH_CTX_GRANTS, ROOM, issue),
  route(DELETE, PATH_CTX_GRANT, ROOM, revoke),
  route(POST, PATH_CTX_GRANT_RESET, ROOM, reset),
  ...CTX_RELEASE_ROUTES,
  route(GET, PATH_CTX_FILTERS, ROOM, (c) => json({ filters: c.core.ctx.store.filters(uidOf(c)) })),
  route(PUT, PATH_CTX_FILTER, ROOM, putFilter),
  route(DELETE, PATH_CTX_FILTER, ROOM, delFilter),
  ...CTX_MENTION_ROUTES,
];
