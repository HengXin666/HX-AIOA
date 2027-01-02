import { AGENT_LOCAL_GUARD, PATH_LOCAL_AGENTS, SETTING_LOCAL_LOST_AFTER, dispatchPickCore, localLine, localLostAfterOf, localLostOf, localPickBlock, localPickCore, type CtxIdleRound, type CtxGrant, type CtxLocalAgent, type LocalAgents, type LocalSwapShadow } from "@hx-aioa/protocol";
import { GET } from "../constants";
import { type Core, ROOM, type Route, route } from "../core";
import { json } from "../http";
import { uidOf } from "../projects/access";
import { aop } from "../aop/run";
import { localBeat, localOnline, localState } from "./local-status";
import { IDLE_LOG_KEY } from "./constants";
import type { DispatchPoints } from "./dispatch-points";

// 本地 Agent 进人员池 (#2419): 颁发人名下的本地令牌和网关 Agent 并排, 每行带状态句与可派判据; 影子换人只记 "本该换"
const SHADOW_MAX = 50;
const SHADOWS = new WeakMap<object, LocalSwapShadow[]>();
// 冷实例回填过的 (#2492): 每个 DO 实例只读一次送达簿
const WARMED = new WeakSet<object>();

/** 颁发人名下活着的本地令牌: 本地种类, 报到过, 没过期, 不是替换中的影子行, 没接网关; 没有令牌库 (读副本, 精简 core) 时为空。 */
export function liveLocals(core: Core, uid: string, now = Date.now()): CtxGrant[] {
  return (core.ctx?.store.grants(uid) ?? []).filter((g) => g.kind === "local" && !!g.joined && g.expires > now && !g.shadowOf && !g.target);
}

/** 主人设置里的失联阈值 (ctx.local.lost.after, 毫秒); 没配 (影子) 或读不到给 undefined, 不判失联。 */
export async function localLostAfter(core: Core): Promise<number | undefined> {
  return localLostAfterOf((await core.config?.settings?.().catch(() => undefined))?.[SETTING_LOCAL_LOST_AFTER]);
}

/** 切点 agent.local.pool 的 core: 每把令牌一行, 状态句同两端 (localLine), 可派判据同选人 (localPickBlock); 配了失联阈值且心跳超时的带 lost, 不派。 */
export function localRows(core: Core, grants: readonly CtxGrant[], now = Date.now(), lostAfter?: number): CtxLocalAgent[] {
  return grants.map((g) => {
    const s = localState(core, g);
    const online = localOnline(core, g.id);
    const beat = localBeat(core, g.id);
    const lost = localLostOf(beat, now, lostAfter);
    const why = localPickBlock({ online, lost, ...(s.blocked ? { blocked: s.blocked } : {}), ...(s.caps ? { caps: s.caps } : {}) }, {}, now);
    return {
      id: g.id,
      name: g.name,
      kind: "local",
      ...(g.product ? { product: g.product } : {}),
      online,
      ...(s.seen ? { seen: s.seen } : {}),
      ...(beat ? { beat } : {}),
      ...(lost ? { lost } : {}),
      ...(s.working ? { working: s.working } : {}),
      ...(s.blocked ? { blocked: s.blocked } : {}),
      ...(s.caps ? { caps: s.caps } : {}),
      ...(s.quota ? { quota: s.quota } : {}),
      guard: AGENT_LOCAL_GUARD,
      inbox: g.local?.inbox?.length ?? 0,
      line: lost ? localLine(s, online, undefined, beat) : localLine(s, online),
      can: !why,
      ...(why ? { why } : {}),
    };
  });
}

/** 人员池的本地行, 经切点 agent.local.pool (插件可改行, 过滤, 加判据)。 */
export async function localPool(core: Core, uid: string, now = Date.now()): Promise<CtxLocalAgent[]> {
  const grants = liveLocals(core, uid, now);
  if (!grants.length) return [];
  const after = await localLostAfter(core);
  return (await aop.run(core, "agent.local.pool", { uid, grants }, async (x) => ({ rows: localRows(core, x.grants, now, after) }))).rows;
}

/** 影子期记一条 "本该换" (只在内存, 最多 SHADOW_MAX 条, 新的在后); 同一把同一原因只留最新一条。 */
export function noteShadow(core: Core, s: LocalSwapShadow): void {
  const list = (SHADOWS.get(core.ctx) ?? []).filter((x) => !(x.gid === s.gid && x.why === s.why));
  SHADOWS.set(core.ctx, [...list, s].slice(-SHADOW_MAX));
  console.info(`本地 Agent 影子换人: ${s.name} 本该换 (${s.why}, 已 ${Math.round(s.age / 1000)} 秒), 影子期只记不换`);
}

/** 冷实例 (DO 回收后) 内存里没有记录时, 从送达簿最近一轮带本地影子的回填一次 (#2492); 没有存储 (精简 core) 不读。 */
async function warmShadows(core: Core): Promise<void> {
  const storage = core.config?.storage;
  if (!core.ctx || !storage || WARMED.has(core.ctx)) return;
  WARMED.add(core.ctx);
  if (SHADOWS.get(core.ctx)?.length) return;
  const log = await storage.get<CtxIdleRound[]>(IDLE_LOG_KEY).catch((e: unknown) => (console.warn("送达簿读不到, 本地影子换人不回填:", e), undefined));
  const last = log?.find((r) => r.localSwap?.length)?.localSwap;
  if (last && !SHADOWS.get(core.ctx)?.length) SHADOWS.set(core.ctx, last.slice(-SHADOW_MAX));
}

/** 颁发人名下本地令牌的影子换人记录 (ctx agents 的 localShadow)。 */
export async function shadowsOf(core: Core, uid: string): Promise<LocalSwapShadow[]> {
  await warmShadows(core);
  const mine = new Set((core.ctx?.store.grants(uid) ?? []).map((g) => g.id));
  return (SHADOWS.get(core.ctx) ?? []).filter((s) => mine.has(s.gid));
}

type PickPoint = DispatchPoints["ctx.dispatch.pick"];
/** 切点 ctx.dispatch.pick 的 core: 网关 Agent 按 dispatchPickCore 分档; 本地行 (#2492) 按 localPickCore 过滤排进 local, 影子期只列不派。 */
export const dispatchPickLocal = async (x: PickPoint["in"]): Promise<PickPoint["out"]> => {
  const local = x.locals?.length ? localPickCore(x.locals) : [];
  return { ...dispatchPickCore(x.agents), ...(local.length ? { local } : {}) };
};

/** GET /api/v1/local-agents (#2496): 账号登录的两端读人员池的本地行, 只回登录人颁发的本地令牌, 与 ctx agents 的 locals 同一份。 */
export const LOCAL_POOL_ROUTES: Route[] = [route(GET, PATH_LOCAL_AGENTS, ROOM, async (c) => json({ locals: await localPool(c.core, uidOf(c)), now: Date.now() } satisfies LocalAgents))];
