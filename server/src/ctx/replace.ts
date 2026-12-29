import {
  CTX_TOKEN_PREFIX,
  ERR_REPLACE_ACTION,
  ERR_REPLACE_BRIDGE,
  ERR_REPLACE_BUSY,
  ERR_REPLACE_KIND,
  ERR_REPLACE_NO_UNDO,
  ERR_REPLACE_OWNER,
  ERR_REPLACE_SAME,
  ERR_REPLACE_SHADOW,
  ERR_REPLACE_TIMEOUT,
  ERR_REPLACED_OLD,
  PATH_CTX_GRANT_REPLACE,
  REPLACE_ACTIONS,
  REPLACE_GRACE_MS,
  REPLACE_JOIN_TIMEOUT_MS,
  REPLACE_WAITS,
  isFamilyProduct,
  replaceDoneLine,
  replaceLive,
  replaceUndoneLine,
  type CtxGrant,
  type CtxGrantTarget,
  type CtxReplace,
  type CtxReplaced,
  type CtxScope,
  type ReplaceReq,
} from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import { mintSecret } from "../auth";
import { CODE_CONFLICT, CODE_FORBIDDEN, CODE_NOT_FOUND, CODE_UNAUTHORIZED, POST } from "../constants";
import { ROOM, type Core, type ReqCtx, type Route, route } from "../core";
import { ApiFail, json } from "../http";
import { bad, body, idParam, uidOf } from "../projects/access";
import { checkTarget } from "./access";
import { CURRENT_SESSION } from "./bridge-init";
import { deliverConnect, deliverFail, grantMode, revokeGrant } from "./grant-points";
import { deliverText } from "./grants-api";
import { agentKinds, pushBots } from "./mention";
import { systemLine } from "./quota-watch";
import { sessionsOf } from "./replace-side";
import { homeTopic, topicReachStrict } from "./topic-scope";

// 无损替换 (#2153, 设计见 issue #2153 图例 3): 换的是钥匙和后面接的账号, 授权 id 不变, 所以名字, @ 句柄, 议题成员, 待办指派, 工作区直授, 排队的 @ 都原样留着
// 影子行先拿新令牌 (范围是空群: 不进名单, 不收 @), 切换时两行对调 hash, 影子行改拿旧令牌直到宽限结束吊销
export type ReplacePoints = {
  "agent.replace.apply": { in: { grant: CtxGrant; by: string; req: ReplaceReq; base: string; now: number }; out: CtxReplaced };
};
type In = ReplacePoints["agent.replace.apply"]["in"];
const POINT = "agent.replace.apply";
const SHADOW_SCOPE: CtxScope = { kind: "room", channel: "" };
const SWAP_SUFFIX = ":swap";
const conflict = (t: string) => new ApiFail(409, CODE_CONFLICT, t);
const sameAccount = (a: CtxGrantTarget, b: CtxGrantTarget | null | undefined) => !!b && a.gateway === b.gateway && a.agentId === b.agentId;
const hashOf = (core: Core, id: string): string | undefined => core.ctx.store.sql.exec<{ hash: string }>("SELECT hash FROM ctx_grant WHERE id = ?", id).toArray()[0]?.hash;
const accountName = (t: CtxGrantTarget) => t.agentId;

/** 切点 agent.replace.apply: core 是七步 (start 做 1 到 3, 之后由新令牌报到与 tick 推进), 插件可收紧预检, 改结果或整个替换。 */
export const replaceApply = (core: Core, x: In) => aop.run(core, POINT, x, (y) => replaceCore(core, y));

async function replaceCore(core: Core, x: In): Promise<CtxReplaced> {
  if (x.grant.uid !== x.by) throw new ApiFail(403, CODE_FORBIDDEN, ERR_REPLACE_OWNER);
  if (x.req.action === "start") return start(core, x);
  if (x.req.action === "undo") return undo(core, x.grant, x.now);
  if (x.req.action === "finish") return finish(core, x.grant, x.now);
  return tick(core, x.grant, x.now);
}

/** 第 1 步 预检: 是桥接且记了网关账号, 同种类的产品, 新账号在自己网关里且不是现在这个; 不过什么都不动。 */
async function preflight(core: Core, g: CtxGrant, req: ReplaceReq): Promise<{ target: CtxGrantTarget; product?: CtxGrant["product"] }> {
  if (g.shadowOf) throw bad(ERR_REPLACE_BRIDGE);
  if (replaceLive(g.replace)) throw conflict(ERR_REPLACE_BUSY);
  const { mode } = await grantMode(core, g);
  if (mode !== "bridge" || !g.target?.accountId) throw conflict(ERR_REPLACE_BRIDGE);
  const product = req.product ?? g.product;
  const { kinds } = await agentKinds(core, g.uid, g.scope.kind === "room" ? g.scope.channel : "");
  const family = kinds[g.kind]?.family;
  if (product && (!family || !isFamilyProduct(family, product))) throw bad(ERR_REPLACE_KIND);
  const target = await checkTarget(core, g.uid, g.kind, req.target);
  if (!target) throw bad(ERR_REPLACE_SAME);
  if (sameAccount(target, g.target)) throw conflict(ERR_REPLACE_SAME);
  return { target, ...(product ? { product } : {}) };
}

/** 第 1 到 3 步: 预检, 影子颁发, 送达接入语 + 续接摘要到新账号的新对话; 送不到吊销影子令牌, 返回服务端原话。 */
async function start(core: Core, x: In): Promise<CtxReplaced> {
  const g = x.grant;
  const to = await preflight(core, g, x.req);
  const minted = await mintSecret(CTX_TOKEN_PREFIX);
  const req = { kind: g.kind, name: g.name, scope: SHADOW_SCOPE, perms: g.perms, ttlMs: Math.max(g.expires - x.now, REPLACE_JOIN_TIMEOUT_MS), triggers: g.triggers, target: to.target, ...(to.product ? { product: to.product } : {}), ...(g.task ? { task: g.task } : {}), ...(g.mention ? { mention: g.mention } : {}), ...(g.filter ? { filter: g.filter } : {}), ...(g.workspace ? { workspace: true } : {}) };
  const made = core.ctx.store.add(g.uid, req, minted, x.now).grant;
  const shadow: CtxGrant = { ...made, shadowOf: g.id, ...(g.avatar ? { avatar: g.avatar } : {}), ...(g.faceSeed ? { faceSeed: g.faceSeed } : {}), ...(g.archive === false ? { archive: false } : {}), ...(g.feed === false ? { feed: false } : {}) };
  core.ctx.store.update(shadow);
  let at: { accountId?: string; projectId?: string };
  try {
    // 接入语按原授权的名字与范围写, 令牌是影子的; 交接包与最近 5 回合按原授权取
    const prompt = await deliverText({ core, url: new URL(x.base) }, { ...shadow, scope: g.scope }, minted.secret, "replace", g);
    at = await deliverConnect(core, { uid: g.uid, name: g.name, target: to.target, prompt, grant: shadow });
  } catch (e) {
    await dropShadow(core, shadow);
    throw deliverFail(e);
  }
  const target = { ...to.target, ...at };
  const anchor = at.projectId ?? CURRENT_SESSION;
  core.ctx.store.update({ ...shadow, target, delivered: x.now, inits: [anchor], anchor });
  const from = { target: g.target!, ...(g.product ? { product: g.product } : {}), sessions: sessionsOf(core, g.id), ...(g.anchor ? { anchor: g.anchor } : {}), ...(g.inits ? { inits: g.inits } : {}) };
  return save(core, g.id, { phase: "joining", step: 4, at: x.now, deadline: x.now + REPLACE_JOIN_TIMEOUT_MS, shadow: shadow.id, wait: x.req.wait ?? "turn", from, to: { target, ...(to.product ? { product: to.product } : {}) } });
}

function save(core: Core, id: string, r: CtxReplace): CtxReplaced {
  const cur = core.ctx.store.grant(id);
  if (!cur) return { replace: r };
  const next = { ...cur, replace: r };
  core.ctx.store.update(next);
  pushBots(core, [next]);
  return { replace: r, grant: next };
}

const dropShadow = (core: Core, s: CtxGrant) => revokeGrant(core, s, "revoke").catch((e: unknown) => console.warn("替换: 收回影子令牌失败:", e));

/** 第 1 到 5 步之后的失败: 吊销影子令牌, 原授权一点不动, 记下原因。 */
async function failed(core: Core, o: CtxGrant, r: CtxReplace, why: string): Promise<CtxReplaced> {
  const s = core.ctx.store.grant(r.shadow);
  if (s) await dropShadow(core, s);
  return save(core, o.id, { ...r, phase: "failed", error: why });
}

/** 推进: 没报到超时就回滚, 报到了且不用等这一回合就切换, 宽限到点就收尾; 其余原样返回。 */
export async function tick(core: Core, o: CtxGrant, now: number): Promise<CtxReplaced> {
  const r = o.replace;
  if (!r) return { replace: null, grant: o };
  if (r.phase === "joining" && now > r.deadline) return failed(core, o, r, ERR_REPLACE_TIMEOUT);
  if (r.phase === "holding" && (r.wait === "now" || !core.ctx.store.busyRooms(o.id, now).length)) return switchOver(core, o, r, now);
  if (r.phase === "grace" && now >= r.deadline) return finish(core, o, now);
  return { replace: r, grant: o };
}

/** 两行对调 hash: 中间没有 await, DO 的同步写一起落库 (一个事务); hash 唯一, 先把 a 挪到临时值。 */
function swapKeys(core: Core, a: CtxGrant, b: CtxGrant, ha: string, hb: string): void {
  const store = core.ctx.store;
  store.rekey(a, `${ha}${SWAP_SUFFIX}`);
  store.rekey(b, ha);
  store.rekey(a, hb);
}

/** 第 5 步 原子切换: 原授权拿新令牌与新账号 (各群对话清掉, 新的接着新对话), 影子行拿旧令牌; 断开两边的长连, 重连后各认各的。 */
function switchOver(core: Core, o: CtxGrant, r: CtxReplace, now: number): Promise<CtxReplaced> {
  const s = core.ctx.store.grant(r.shadow);
  const hO = hashOf(core, o.id), hS = s && hashOf(core, s.id);
  if (!s || !hO || !hS) return failed(core, o, r, ERR_REPLACE_SHADOW);
  const { stale: _s, product: _p, told: _t, ...rest } = o;
  const product = r.to.product ?? o.product;
  const next: CtxGrant = { ...rest, target: s.target!, ...(product ? { product } : {}), ...(s.delivered ? { delivered: s.delivered } : {}), ...(s.inits ? { inits: s.inits } : {}), ...(s.anchor ? { anchor: s.anchor } : {}), replace: { ...r, phase: "grace", step: 6, switched: now, deadline: now + REPLACE_GRACE_MS } };
  const hold: CtxGrant = { ...s, target: r.from.target };
  swapKeys(core, hold, next, hS, hO);
  core.ctx.revoked(o.id), core.ctx.revoked(s.id);
  pushBots(core, [next]);
  return Promise.resolve({ replace: next.replace!, grant: next });
}

/** 第 6 步 撤回: 宽限期内反向切换 (旧令牌, 旧账号, 各群旧对话放回), 吊销新令牌。 */
async function undo(core: Core, o: CtxGrant, now: number): Promise<CtxReplaced> {
  const r = o.replace;
  const s = r && core.ctx.store.grant(r.shadow);
  const hNew = hashOf(core, o.id), hOld = s && hashOf(core, s.id);
  if (!r || r.phase !== "grace" || now >= r.deadline || !s || !hNew || !hOld) throw conflict(ERR_REPLACE_NO_UNDO);
  const { product: _p, anchor: _a, inits: _i, told: _t, ...rest } = o;
  const back: CtxGrant = { ...rest, target: r.from.target, ...(r.from.product ? { product: r.from.product } : {}), ...(r.from.anchor ? { anchor: r.from.anchor } : {}), ...(r.from.inits ? { inits: r.from.inits } : {}), replace: { ...r, phase: "undone", deadline: now } };
  const hold: CtxGrant = { ...s, target: r.to.target };
  swapKeys(core, hold, back, hOld, hNew);
  for (const [room, sess] of Object.entries(r.from.sessions ?? {})) core.ctx.store.saveSession(o.id, room, sess);
  core.ctx.revoked(o.id);
  await dropShadow(core, core.ctx.store.grant(s.id) ?? hold);
  await say(core, back, replaceUndoneLine(back.name));
  pushBots(core, [back]);
  return { replace: back.replace!, grant: back };
}

/** 第 7 步 收尾: 吊销旧令牌 (影子行) 与它关联的工作区代码权限, 群里说一行; 吊销没成记成待收回 (error), 对账时再收。 */
async function finish(core: Core, o: CtxGrant, now: number): Promise<CtxReplaced> {
  const r = o.replace;
  if (!r || (r.phase !== "grace" && !(r.phase === "done" && r.error))) {
    if (r?.phase === "done") return { replace: r, grant: o };
    throw conflict(ERR_REPLACE_NO_UNDO);
  }
  const s = core.ctx.store.grant(r.shadow);
  const out = s ? await revokeGrant(core, s, "revoke").catch(() => null) : { revoked: true };
  const error = !out?.revoked ? "旧令牌没收回成, 记成待收回, 对账时再收" : "pending" in out && out.pending ? "旧令牌的工作区代码权限等 hxoad 在线补删" : undefined;
  const done: CtxReplace = { ...r, phase: "done", step: 7, deadline: Math.min(r.deadline, now) };
  if (error) done.error = error;
  else delete done.error;
  const saved = save(core, o.id, done);
  if (r.phase === "grace") await say(core, saved.grant ?? o, replaceDoneLine(o.name, accountName(r.to.target)));
  return saved;
}

async function say(core: Core, g: CtxGrant, text: string): Promise<void> {
  if (g.scope.kind !== "room") return;
  await systemLine(core, g.scope.channel, text, homeTopic(topicReachStrict(core, g), g)).catch((e: unknown) => console.warn("替换: 群里系统消息没发出:", e));
}

/**
 * 外接令牌请求进来时 (route.ts handleCtx): 认出是影子行就在这里推进替换。新令牌第一次用 = 第 4 步报到, 能切就当场切, 这次请求按原授权接着跑;
 * 还要等这一回合的回 409 让它稍后再来; 切换后的旧令牌一律 401 (不再收 @)。返回原授权或要回的错。
 */
export async function shadowGate(core: Core, s: CtxGrant, now = Date.now()): Promise<CtxGrant | ApiFail> {
  const o = s.shadowOf ? core.ctx.store.grant(s.shadowOf) : null;
  const r = o?.replace;
  if (!o || !r || r.shadow !== s.id || !replaceLive(r)) {
    if (!(r?.phase === "done" && r.error && o && (await finish(core, o, now)))) await dropShadow(core, s);
    return new ApiFail(401, CODE_UNAUTHORIZED, ERR_REPLACED_OLD);
  }
  if (r.phase === "grace") return (await tick(core, o, now), new ApiFail(401, CODE_UNAUTHORIZED, ERR_REPLACED_OLD));
  if (r.phase === "joining") {
    if (now > r.deadline) return (await failed(core, o, r, ERR_REPLACE_TIMEOUT), new ApiFail(401, CODE_UNAUTHORIZED, ERR_REPLACE_TIMEOUT));
    save(core, o.id, { ...r, phase: "holding", step: 5 });
    core.sockets.toUser(o.uid, core.users.ownerId(), { t: "agent_joined", channel: o.scope.kind === "room" ? o.scope.channel : "", ref: o.id, name: o.name });
  }
  const out = await tick(core, core.ctx.store.grant(o.id) ?? o, now);
  return out.replace?.phase === "grace" ? (core.ctx.store.grant(o.id) ?? o) : new ApiFail(409, CODE_CONFLICT, ERR_REPLACE_SHADOW);
}

/** 对账时 (半小时一次) 把颁发人名下还在替换的推进一下: 没报到超时回滚, 宽限到点收尾, 待收回的再收。 */
export async function replaceSweep(core: Core, uid: string, now = Date.now()): Promise<void> {
  for (const g of core.ctx.store.grants(uid)) {
    const r = g.replace;
    if (r && (replaceLive(r) || (r.phase === "done" && r.error))) await (r.phase === "done" ? finish(core, g, now) : tick(core, g, now)).catch((e: unknown) => console.warn("替换对账失败:", e));
  }
}

function reqArg(v: Record<string, unknown>): ReplaceReq {
  const action = v.action as ReplaceReq["action"];
  if (!REPLACE_ACTIONS.includes(action)) throw bad(ERR_REPLACE_ACTION);
  const wait = v.wait === undefined ? undefined : REPLACE_WAITS.find((w) => w === v.wait);
  if (v.wait !== undefined && !wait) throw bad(ERR_REPLACE_ACTION);
  return { action, ...(v.target !== undefined ? { target: v.target as CtxGrantTarget } : {}), ...(typeof v.product === "string" ? { product: v.product as CtxGrant["product"] & string } : {}), ...(wait ? { wait } : {}) };
}

/** POST /ctx-grants/{id}/replace: 只有接入人; 别人的与不存在的一样 404, 不泄漏有没有这把。 */
async function replaceRoute(c: ReqCtx): Promise<Response> {
  const uid = uidOf(c);
  const g = c.core.ctx.store.grant(idParam(c));
  if (!g || g.shadowOf) throw new ApiFail(404, CODE_NOT_FOUND, "外接令牌不存在");
  if (g.uid !== uid) throw new ApiFail(403, CODE_FORBIDDEN, ERR_REPLACE_OWNER);
  const req = reqArg(await body(c));
  return json(await replaceApply(c.core, { grant: g, by: uid, req, base: c.url.origin, now: Date.now() }));
}

export const CTX_REPLACE_ROUTES: Route[] = [route(POST, PATH_CTX_GRANT_REPLACE, ROOM, replaceRoute)];
