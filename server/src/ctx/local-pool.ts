import { AGENT_LOCAL_GUARD, PATH_LOCAL_AGENTS, localLine, localPickBlock, type CtxGrant, type CtxLocalAgent, type LocalAgents, type LocalSwapShadow } from "@hx-aioa/protocol";
import { GET } from "../constants";
import { type Core, ROOM, type Route, route } from "../core";
import { json } from "../http";
import { uidOf } from "../projects/access";
import { aop } from "../aop/run";
import { localOnline, localState } from "./local-status";

// 本地 Agent 进人员池 (#2419): 颁发人名下的本地令牌和网关 Agent 并排, 每行带状态句与可派判据; 影子换人只记 "本该换"
const SHADOW_MAX = 50;
const SHADOWS = new WeakMap<object, LocalSwapShadow[]>();

/** 颁发人名下活着的本地令牌: 本地种类, 报到过, 没过期, 不是替换中的影子行, 没接网关; 没有令牌库 (读副本, 精简 core) 时为空。 */
export function liveLocals(core: Core, uid: string, now = Date.now()): CtxGrant[] {
  return (core.ctx?.store.grants(uid) ?? []).filter((g) => g.kind === "local" && !!g.joined && g.expires > now && !g.shadowOf && !g.target);
}

/** 切点 agent.local.pool 的 core: 每把令牌一行, 状态句同两端 (localLine), 可派判据同选人 (localPickBlock)。 */
export function localRows(core: Core, grants: readonly CtxGrant[], now = Date.now()): CtxLocalAgent[] {
  return grants.map((g) => {
    const s = localState(core, g);
    const online = localOnline(core, g.id);
    const why = localPickBlock({ online, ...(s.blocked ? { blocked: s.blocked } : {}), ...(s.caps ? { caps: s.caps } : {}) }, {}, now);
    return {
      id: g.id,
      name: g.name,
      kind: "local",
      ...(g.product ? { product: g.product } : {}),
      online,
      ...(s.seen ? { seen: s.seen } : {}),
      ...(s.working ? { working: s.working } : {}),
      ...(s.blocked ? { blocked: s.blocked } : {}),
      ...(s.caps ? { caps: s.caps } : {}),
      ...(s.quota ? { quota: s.quota } : {}),
      guard: AGENT_LOCAL_GUARD,
      inbox: g.local?.inbox?.length ?? 0,
      line: localLine(s, online),
      can: !why,
      ...(why ? { why } : {}),
    };
  });
}

/** 人员池的本地行, 经切点 agent.local.pool (插件可改行, 过滤, 加判据)。 */
export async function localPool(core: Core, uid: string, now = Date.now()): Promise<CtxLocalAgent[]> {
  const grants = liveLocals(core, uid, now);
  if (!grants.length) return [];
  return (await aop.run(core, "agent.local.pool", { uid, grants }, async (x) => ({ rows: localRows(core, x.grants, now) }))).rows;
}

/** 影子期记一条 "本该换" (只在内存, 最多 SHADOW_MAX 条, 新的在后); 同一把同一原因只留最新一条。 */
export function noteShadow(core: Core, s: LocalSwapShadow): void {
  const list = (SHADOWS.get(core.ctx) ?? []).filter((x) => !(x.gid === s.gid && x.why === s.why));
  SHADOWS.set(core.ctx, [...list, s].slice(-SHADOW_MAX));
  console.info(`本地 Agent 影子换人: ${s.name} 本该换 (${s.why}, 已 ${Math.round(s.age / 1000)} 秒), 影子期只记不换`);
}

/** 颁发人名下本地令牌的影子换人记录 (ctx agents 的 localShadow)。 */
export const shadowsOf = (core: Core, uid: string): LocalSwapShadow[] => {
  const mine = new Set((core.ctx?.store.grants(uid) ?? []).map((g) => g.id));
  return (SHADOWS.get(core.ctx) ?? []).filter((s) => mine.has(s.gid));
};

/** GET /api/v1/local-agents (#2496): 账号登录的两端读人员池的本地行, 只回登录人颁发的本地令牌, 与 ctx agents 的 locals 同一份。 */
export const LOCAL_POOL_ROUTES: Route[] = [route(GET, PATH_LOCAL_AGENTS, ROOM, async (c) => json({ locals: await localPool(c.core, uidOf(c)), now: Date.now() } satisfies LocalAgents))];
