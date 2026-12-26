import { bridgeBlocked, bridgeBusy, ctxBridgeState, quotaErrorLike, POOL_ERR_STUCK, POOL_ERR_BUSY, POOL_ERR_REFUSED, POOL_REUSE_MIN_LEFT_MS, type CtxAgentBridge, type CtxDispatchBridgeReq, type CtxDispatchBridged, type CtxGatewayAgent, type CtxGrant } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_CONFLICT } from "../constants";
import type { Core } from "../core";
import { ApiFail } from "../http";
import { clearNoWorkspace, refusedAt, refusedOf } from "./dispatch-fail";
import { ERR_BRIDGE_NO_WS, ERR_BRIDGE_READONLY } from "./constants";
import { revokeGrant } from "./grant-points";

// 人员池 (#1251): 网关 Agent 行合并颁发人的桥接令牌; 派活命中已接入且空闲的令牌就复用 (改议题范围), 不铸新令牌不换名字
const BRIDGE_KIND = "cloud-user";
const GATEWAY_BUSY = "busy";
const keyOf = (gateway: string, agentId: string) => `${gateway}\u0000${agentId}`;
type Room = Extract<CtxGrant["scope"], { kind: "room" }>;
export type Live = { g: CtxGrant; b: CtxAgentBridge };

/** 颁发人没过期的桥接令牌连同状态; 一条 bridgeLatestMany 取完最近一回合。 */
export function liveBridges(core: Core, uid: string, now: number): Live[] {
  const mine = core.ctx.store.grants(uid).filter((g) => g.kind === BRIDGE_KIND && !!g.target && g.expires > now && g.scope.kind === "room");
  if (!mine.length) return [];
  const last = core.ctx.store.bridgeLatestMany(mine.map((g) => g.id));
  return mine.map((g) => {
    const s = g.scope as Room;
    const l = last.get(g.id) ?? null;
    const { state, reason } = ctxBridgeState(g, l, now);
    const lastActive = Math.max(g.used ?? 0, g.joined ?? 0, g.delivered ?? 0, l?.at ?? 0, l?.done ?? 0);
    return { g, b: { id: g.id, name: g.name, room: s.channel, ...(s.topic ? { topic: s.topic } : {}), state, ...(reason ? { reason } : {}), lastActive, ...(g.workspace ? {} : { noWorkspace: true as const }) } };
  });
}

/**
 * 存量旧接入自动补好 (#1821): 要带工作区接某个网关 Agent 时, 颁发人名下指着它的没带工作区的旧令牌 (报到没报到都算) 先收回,
 * 后面照新接的走 (铸新令牌, 带工作区, 接入说明直送); 回合真在跑的不动, 交给选人闸门 409。返回收回了几把。
 */
export async function dropStale(core: Core, uid: string, req: CtxDispatchBridgeReq, now = Date.now()): Promise<number> {
  if (!req.workspace) return 0;
  // 以前因 工作区没开 记的拒接不再拦 (这次接入带着工作区), 别的拒接类照留
  clearNoWorkspace(core, uid, req.gateway, req.agentId);
  let n = 0;
  for (const x of liveBridges(core, uid, now))
    if (x.b.noWorkspace && x.b.state !== "working" && x.g.target!.gateway === req.gateway && x.g.target!.agentId === req.agentId && (await revokeGrant(core, x.g, "revoke")).revoked) n++;
  return n;
}

/** 同一 Agent 多把令牌时: 在跑的优先, 其次最近活动的。 */
const better = (x: Live, y: Live | undefined) => !y || (bridgeBusy(x.b) && !bridgeBusy(y.b)) || (bridgeBusy(x.b) === bridgeBusy(y.b) && x.b.lastActive > y.b.lastActive);

function byAgent(list: Live[]): Map<string, Live> {
  const out = new Map<string, Live>();
  for (const x of list) {
    const k = keyOf(x.g.target!.gateway, x.g.target!.agentId);
    if (better(x, out.get(k))) out.set(k, x);
  }
  return out;
}

/** agents 行加 bridge; 桥接在跑或待报到算忙 (网关桌面没开时快照报不了忙)。 */
export function withBridges(core: Core, uid: string, rows: CtxGatewayAgent[], now = Date.now()): void {
  if (!core.ctx?.store) return;
  const map = byAgent(liveBridges(core, uid, now));
  const refused = refusedOf(core, uid);
  for (const a of rows) {
    // 拒接过的 (#1294) 标出来, 不进可派, 令牌过期也不解除
    const r = refusedAt(refused, a.gateway, a.agentId);
    if (r) a.refused = r;
    const x = map.get(keyOf(a.gateway, a.agentId));
    if (!x) continue;
    a.bridge = x.b;
    if (bridgeBusy(x.b) && !a.busy) Object.assign(a, { busy: true, busySource: "bridge" as const });
    // 上一回合因额度失败 (#1266, 转发记录存库, 换实例不丢): 当额度用完, 不进可派
    if (x.b.state === "error" && quotaErrorLike(x.b.reason ?? "")) a.quotaOut = true;
  }
}

/**
 * 派活先复用 (#1251): 目标 Agent 在同一群有已报到, 空闲, 还剩够久的令牌就改到新议题 (清旧上游对话, 下一次 @ 新开, 同 #881 回群), 回 reused;
 * 在干活时 409; 没有可复用的回 null, 照旧接新的。
 */
export function reuseBridge(core: Core, uid: string, req: CtxDispatchBridgeReq, now = Date.now()): CtxDispatchBridged | null {
  const same = liveBridges(core, uid, now).filter((x) => x.g.target!.gateway === req.gateway && x.g.target!.agentId === req.agentId && x.b.room === req.room && !!x.g.joined);
  const busy = same.find((x) => bridgeBusy(x.b));
  if (busy) throw new ApiFail(409, CODE_CONFLICT, POOL_ERR_BUSY(busy.b.name, busy.b.topic));
  const hit = same.filter((x) => x.b.state === "idle" && x.g.expires - now > POOL_REUSE_MIN_LEFT_MS).sort((a, b) => b.b.lastActive - a.b.lastActive)[0];
  if (!hit) return null;
  const g = hit.g;
  const from = (g.scope as Room).topic;
  if (from === req.topic) return { grant: g, delivered: true, reused: { from } };
  const { projectId: _old, ...target } = g.target!;
  const next: CtxGrant = { ...g, scope: { kind: "room", channel: req.room, ...(req.topic ? { topic: req.topic } : {}) }, target };
  core.ctx.store.update(next);
  core.ctx.store.dropSessions(g.id);
  return { grant: next, delivered: true, reused: from ? { from } : {} };
}

/**
 * 选人闸门 (#1266): 不管调度方点名还是自动选, 接人前都过一遍。一人同时只做一件: 它任何群里有回合在跑或待报到, 或网关报忙, 就 409 跳过;
 * 上一回合叫不醒, 拒绝接活, 额度失败 (桥接记录 timeout / error) 的也 409, 不再选它, 原因照记录写; 拒接过 (#1294) 的不看令牌, 一律 409。
 */
export function agentGate(core: Core, uid: string, gateway: string, agentId: string, a: { name: string; status?: string; activity?: unknown }, now = Date.now()): void {
  const mine = liveBridges(core, uid, now).filter((x) => x.g.target!.gateway === gateway && x.g.target!.agentId === agentId);
  const busy = mine.find((x) => bridgeBusy(x.b));
  if (busy) throw new ApiFail(409, CODE_CONFLICT, POOL_ERR_BUSY(busy.b.name, busy.b.topic));
  if (a.status === GATEWAY_BUSY || a.activity) throw new ApiFail(409, CODE_CONFLICT, POOL_ERR_BUSY(a.name));
  const r = refusedAt(refusedOf(core, uid), gateway, agentId);
  if (r) throw new ApiFail(409, CODE_CONFLICT, POOL_ERR_REFUSED(a.name, r.kind, r.said));
  const last = byAgent(mine).get(keyOf(gateway, agentId));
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
