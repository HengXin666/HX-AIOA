import { AGENT_KIND_CAPS, agentBridgeOf, agentKey, quotaBlock, withAgentQuota, type CloudQuotaAccount, type CtxGatewayAgent as Row, bridgeGrantOf, betterBridge, bridgeBlocked, bridgeBusy, withBridgesOf, POOL_ERR_STUCK, POOL_ERR_BUSY, POOL_ERR_REFUSED, POOL_HELD, POOL_REUSE_MIN_LEFT_MS, type CtxAgentBridge, type CtxBridgeState, type CtxDispatchBridgeReq, type CtxDispatchBridged, type CtxGatewayAgent, type CtxGrant, type CtxGrantSwap } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_CONFLICT } from "../constants";
import type { Core } from "../core";
import { ApiFail } from "../http";
import { clearNoWorkspace, refusedAt, refusedOf } from "./dispatch-fail";
import { ERR_BRIDGE_NO_WS, ERR_BRIDGE_READONLY } from "./constants";
import { revokeGrant } from "./grant-points";
import type { Bridge } from "./store";
import type { CloudAgentService } from "../cloud-agent/service";
import { accountReading } from "./quota-out";
import { WHY_TOPIC, anchored, markStale, staleWhy } from "./bridge-anchor";

// 人员池 (#1251): 网关 Agent 行合并颁发人的桥接令牌; 派活命中已接入且空闲的令牌就复用 (改议题范围), 不铸新令牌不换名字
const GATEWAY_BUSY = "busy";
type Room = Extract<CtxGrant["scope"], { kind: "room" }>;
export type Live = { g: CtxGrant; b: CtxAgentBridge; last: Bridge | null };

/** 颁发人没过期的桥接令牌连同状态; 一条 bridgeLatestMany 取完最近一回合。 */
export function liveBridges(core: Core, uid: string, now: number): Live[] {
  const mine = core.ctx.store.grants(uid).filter((g) => AGENT_KIND_CAPS[g.kind].bridged && !!g.target && g.expires > now && g.scope.kind === "room");
  if (!mine.length) return [];
  const last = core.ctx.store.bridgeLatestMany(mine.map((g) => g.id));
  return mine.map((g) => ({ g, b: agentBridgeOf(bridgeGrantOf(g, last.get(g.id) ?? null), now), last: last.get(g.id) ?? null }));
}

/**
 * 存量旧接入自动补好 (#1821): 要带工作区接某个网关 Agent 时, 颁发人名下指着它的工作区不通的旧令牌 (wsBlockOf: 没带工作区或自检没过, #2024; 报到没报到都算) 先收回,
 * 后面照新接的走 (铸新令牌, 带工作区, 接入说明直送); 回合真在跑的不动, 交给选人闸门 409。返回收回了几把。
 */
export async function dropStale(core: Core, uid: string, req: CtxDispatchBridgeReq, now = Date.now()): Promise<number> {
  if (!req.workspace) return 0;
  // 以前因 工作区没开 记的拒接不再拦 (这次接入带着工作区), 别的拒接类照留
  clearNoWorkspace(core, uid, req.gateway, req.agentId);
  let n = 0;
  for (const x of liveBridges(core, uid, now))
    if (x.b.wsBlock && x.b.state !== "working" && x.g.target!.gateway === req.gateway && x.g.target!.agentId === req.agentId && (await revokeGrant(core, x.g, "revoke")).revoked) n++;
  return n;
}

function byAgent(list: Live[]): Map<string, Live> {
  const out = new Map<string, Live>();
  for (const x of list) {
    const k = agentKey(x.g.target!.gateway, x.g.target!.agentId);
    if (betterBridge(x.b, out.get(k)?.b)) out.set(k, x);
  }
  return out;
}

type Held = { room: string; topic?: number; gateway: string; agentId: string; workspace?: boolean };
/**
 * 同议题已有接入 (#1853): 颁发人在同一群同一议题 (都没议题也算) 已有空闲, 在干, 待报到的别的 Agent, 空闲优先, 再在干, 再待报到, 同档取最近活动;
 * 同一 Agent 的重接交给 unjoined / dropStale / reuseBridge; 要工作区时没带工作区的老接入不算; 自动换人没换成记过的 (autoSwap, 本身卡着) 不算; 需重接的 (#2107) 不算。
 */
export function topicHeldAll(core: Core, uid: string, req: Held, now = Date.now(), states: readonly CtxBridgeState[] = POOL_HELD): Live[] {
  const rank = (x: Live) => states.indexOf(x.b.state);
  return liveBridges(core, uid, now)
    .filter((x) => x.b.room === req.room && x.b.topic === req.topic && states.includes(x.b.state) && !(x.g.target!.gateway === req.gateway && x.g.target!.agentId === req.agentId) && (!req.workspace || !x.b.wsBlock) && !(x.g as CtxGrantSwap).autoSwap && !staleWhy(core, x.g))
    .sort((a, b) => rank(a) - rank(b) || b.b.lastActive - a.b.lastActive);
}

/** 读数折成判据要的额度字段 (同人员池行, withAgentQuota)。 */
export function readingRow(q: CloudQuotaAccount | undefined): Pick<Row, "quotaLeft" | "quotaOut" | "quotaMeters"> {
  const r = { gateway: "", agentId: "", name: "", gatewayName: "", busy: false } as Row;
  withAgentQuota(r, q);
  return r;
}

/** 系统自己挑人 (#1929): 议题里已有的人也要额度可派 (pickBlock 的额度部分, 单查读数) 才转给它; 一个都不行给 undefined, 照旧接这次挑的人。 */
export async function topicHeldUsable(core: Core, grant: CtxGrant, svc: () => CloudAgentService, req: Held, now = Date.now(), states: readonly CtxBridgeState[] = POOL_HELD): Promise<Live | undefined> {
  for (const x of topicHeldAll(core, grant.uid, req, now, states)) {
    const t = x.g.target!;
    if (!quotaBlock(readingRow(await accountReading(svc(), t.gateway, t.accountId)))) return x;
  }
  return undefined;
}

export const POOL_ERR_AUTO = (name: string, why: string) => `${name} 不可自动派: ${why}, 换一位 (hxaioa ctx agents --pick)`;
/** 系统自己挑的人接前再核额度 (#1929): 读不出, 已用超过 85%, 总量太小或未知都 409, 调度方换下一位。 */
export function autoGate(name: string, q: CloudQuotaAccount | undefined): void {
  const why = quotaBlock(readingRow(q));
  if (why) throw new ApiFail(409, CODE_CONFLICT, POOL_ERR_AUTO(name, why));
}

/** agents 行加 bridge; 桥接在跑或待报到算忙 (网关桌面没开时快照报不了忙)。 */
export function withBridges(core: Core, uid: string, rows: CtxGatewayAgent[], now = Date.now()): void {
  if (!core.ctx?.store) return;
  const map = new Map([...byAgent(liveBridges(core, uid, now))].map(([k, x]) => [k, x.b]));
  const refused = refusedOf(core, uid, now);
  withBridgesOf(rows, map, (gw, id) => refusedAt(refused, gw, id));
}

/**
 * 派活先复用 (#1251): 目标 Agent 在同一群有已报到, 空闲, 还剩够久的令牌, 同一议题且接入说明的对话还在就原样复用, 回 reused;
 * 要进别的议题, 或这把接入需重接 (#2107: 接入说明的对话丢了, 拒接过, 标过), 就收回它回 renew, 调用方照新接的走 (新开会话直送接入说明);
 * 在干活时 409; 没有可复用的回 null, 照旧接新的。
 */
export async function reuseBridge(core: Core, uid: string, req: CtxDispatchBridgeReq, now = Date.now()): Promise<CtxDispatchBridged | { renew: { from: string; why: string; fromTopic?: number } } | null> {
  const same = liveBridges(core, uid, now).filter((x) => x.g.target!.gateway === req.gateway && x.g.target!.agentId === req.agentId && x.b.room === req.room && !!x.g.joined);
  const busy = same.find((x) => bridgeBusy(x.b));
  if (busy) throw new ApiFail(409, CODE_CONFLICT, POOL_ERR_BUSY(busy.b.name, busy.b.topic));
  const hit = same.filter((x) => x.b.state === "idle" && x.g.expires - now > POOL_REUSE_MIN_LEFT_MS).sort((a, b) => b.b.lastActive - a.b.lastActive)[0];
  if (!hit) return null;
  const g = hit.g;
  const from = (g.scope as Room).topic;
  const why = staleWhy(core, g) || (from === req.topic ? "" : WHY_TOPIC);
  if (!why) return { grant: g, delivered: true, reused: { from } };
  markStale(core, g.id, why, now);
  await revokeGrant(core, g, "revoke");
  return { renew: { from: g.id, why, ...(from ? { fromTopic: from } : {}) } };
}

/** 桥接令牌改到群里的另一个议题 (不写是群流): 直送过接入说明的留在那个对话 (#2107, 新对话没有接入说明会被拒接), 其余上游对话按议题开, 旧的作废。 */
export function moveBridge(core: Core, g: CtxGrant, room: string, topic?: number): CtxGrant {
  const { projectId: _old, ...target } = g.target!;
  const next: CtxGrant = { ...g, scope: { kind: "room", channel: room, ...(topic ? { topic } : {}) }, target: anchored(g) ? g.target! : target };
  core.ctx.store.update(next);
  core.ctx.store.dropSessions(g.id);
  return next;
}

/** 这个网关 Agent 在颁发人名下哪儿都没有回合在跑或排队。 */
export const agentIdle = (core: Core, g: CtxGrant, now = Date.now()): boolean =>
  !liveBridges(core, g.uid, now).some((x) => x.g.target!.gateway === g.target!.gateway && x.g.target!.agentId === g.target!.agentId && bridgeBusy(x.b));

/**
 * 选人闸门 (#1266): 不管调度方点名还是自动选, 接人前都过一遍。一人同时只做一件: 它任何群里有回合在跑或待报到, 或网关报忙, 就 409 跳过;
 * 上一回合叫不醒, 拒绝接活, 额度失败 (桥接记录 timeout / error) 的也 409, 不再选它, 原因照记录写; 拒接过 (#1294) 的不看令牌, 一律 409。
 */
export function agentGate(core: Core, uid: string, gateway: string, agentId: string, a: { name: string; status?: string; activity?: unknown }, now = Date.now()): void {
  const mine = liveBridges(core, uid, now).filter((x) => x.g.target!.gateway === gateway && x.g.target!.agentId === agentId);
  const busy = mine.find((x) => bridgeBusy(x.b));
  if (busy) throw new ApiFail(409, CODE_CONFLICT, POOL_ERR_BUSY(busy.b.name, busy.b.topic));
  if (a.status === GATEWAY_BUSY || a.activity) throw new ApiFail(409, CODE_CONFLICT, POOL_ERR_BUSY(a.name));
  const r = refusedAt(refusedOf(core, uid, now), gateway, agentId);
  if (r) throw new ApiFail(409, CODE_CONFLICT, POOL_ERR_REFUSED(a.name, r.kind, r.said));
  const last = byAgent(mine).get(agentKey(gateway, agentId));
  if (last && bridgeBlocked(last.b)) throw new ApiFail(409, CODE_CONFLICT, POOL_ERR_STUCK(last.b.name, last.b.reason));
}

const UNPROCESSABLE = 422;

/** 接人默认带工作区 (#1636): 没写就带; 只读看看要 workspace: false 加 readonly: true 明说, 只写 false 拦下。 */
export function bridgeWs(b: Record<string, unknown>): { workspace: true } | { readonly: true } {
  if (b.workspace !== false) return { workspace: true };
  if (b.readonly === true) return { readonly: true };
  throw new ApiFail(400, CODE_BAD_REQUEST, ERR_BRIDGE_READONLY);
}

/** 要了工作区却没接上 (#1636 兜底, 正常由 hxoa 切面接人前拦): 新接的当场收回, 复用与待报到的不原样放过, 都 422 说清。 */
export async function wsLanded(core: Core, req: CtxDispatchBridgeReq, out: CtxDispatchBridged): Promise<CtxDispatchBridged> {
  if (!req.workspace || out.grant.workspace) return out;
  const fresh = !out.reused && out.nudged === undefined && !out.dup;
  if (fresh) await revokeGrant(core, out.grant, "revoke").catch(() => undefined);
  const why = out.workspaceReport?.map((w) => w.reason).find(Boolean);
  throw new ApiFail(UNPROCESSABLE, CODE_BAD_REQUEST, `${ERR_BRIDGE_NO_WS}${why ? `: ${why}` : ""}${fresh ? "; 已收回刚发的令牌" : `; ${out.grant.name} 是没带工作区的老接入, 没原样复用`}`);
}
