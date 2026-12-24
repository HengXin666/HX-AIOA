import { bridgeWorking, ctxBridgeState, POOL_ERR_BUSY, POOL_REUSE_MIN_LEFT_MS, type CtxAgentBridge, type CtxDispatchBridgeReq, type CtxDispatchBridged, type CtxGatewayAgent, type CtxGrant } from "@hx-aioa/protocol";
import { CODE_CONFLICT } from "../constants";
import type { Core } from "../core";
import { ApiFail } from "../http";

// 人员池 (#1251): 网关 Agent 行合并颁发人的桥接令牌; 派活命中已接入且空闲的令牌就复用 (改议题范围), 不铸新令牌不换名字
const BRIDGE_KIND = "cloud-user";
const keyOf = (gateway: string, agentId: string) => `${gateway}\u0000${agentId}`;
type Room = Extract<CtxGrant["scope"], { kind: "room" }>;
type Live = { g: CtxGrant; b: CtxAgentBridge };

/** 颁发人没过期的桥接令牌连同状态; 一条 bridgeLatestMany 取完最近一回合。 */
function liveBridges(core: Core, uid: string, now: number): Live[] {
  const mine = core.ctx.store.grants(uid).filter((g) => g.kind === BRIDGE_KIND && !!g.target && g.expires > now && g.scope.kind === "room");
  if (!mine.length) return [];
  const last = core.ctx.store.bridgeLatestMany(mine.map((g) => g.id));
  return mine.map((g) => {
    const s = g.scope as Room;
    const l = last.get(g.id) ?? null;
    const { state, reason } = ctxBridgeState(g, l, now);
    const lastActive = Math.max(g.used ?? 0, g.joined ?? 0, g.delivered ?? 0, l?.at ?? 0, l?.done ?? 0);
    return { g, b: { id: g.id, name: g.name, room: s.channel, ...(s.topic ? { topic: s.topic } : {}), state, ...(reason ? { reason } : {}), lastActive } };
  });
}

/** 同一 Agent 多把令牌时: 在跑的优先, 其次最近活动的。 */
const better = (x: Live, y: Live | undefined) => !y || (bridgeWorking(x.b) && !bridgeWorking(y.b)) || (bridgeWorking(x.b) === bridgeWorking(y.b) && x.b.lastActive > y.b.lastActive);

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
  for (const a of rows) {
    const x = map.get(keyOf(a.gateway, a.agentId));
    if (!x) continue;
    a.bridge = x.b;
    if (bridgeWorking(x.b) && !a.busy) Object.assign(a, { busy: true, busySource: "bridge" as const });
  }
}

/**
 * 派活先复用 (#1251): 目标 Agent 在同一群有已报到, 空闲, 还剩够久的令牌就改到新议题 (清旧上游对话, 下一次 @ 新开, 同 #881 回群), 回 reused;
 * 在干活时 409; 没有可复用的回 null, 照旧接新的。
 */
export function reuseBridge(core: Core, uid: string, req: CtxDispatchBridgeReq, now = Date.now()): CtxDispatchBridged | null {
  const same = liveBridges(core, uid, now).filter((x) => x.g.target!.gateway === req.gateway && x.g.target!.agentId === req.agentId && x.b.room === req.room && !!x.g.joined);
  const busy = same.find((x) => bridgeWorking(x.b));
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
