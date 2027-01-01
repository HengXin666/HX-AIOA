import { AGENT_LOCAL_GUARD, CTX_WORKING_TTL_S, applyStatus, ctxSourceId, localWork, parseStatus, type AgentLocalState, type CtxGrant, type CtxGrantLocal, type CtxStatusReq, type CtxStatusResult } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import { CODE_FORBIDDEN } from "../constants";
import type { Core } from "../core";
import { ApiFail, json, readJson } from "../http";
import { attOf } from "../sockets";
import { SECOND_MS, errCtxPermMissing } from "./constants";
import { listenTag } from "./listen";
import { botName } from "./mention";
import { bad, roomDenied } from "./read";
import type { CtxReq } from "./route";
import { CtxReader } from "./view";

// 本地 Agent 状态 (#2419): 在干活与额度只在内存 (瞬时状态不落库, AGENTS.md 第 6 节), 能力与阻塞变了才写令牌行 (DO 回收后阻塞仍挡住派活)
type Mem = Pick<AgentLocalState, "working" | "quota" | "seen">;
const MEMS = new WeakMap<object, Map<string, Mem>>();
const memOf = (core: Core): Map<string, Mem> => {
  let m = MEMS.get(core.ctx);
  if (!m) MEMS.set(core.ctx, (m = new Map()));
  return m;
};

/** 一把令牌此刻的本地状态: 内存的在干活 / 额度 / 最近上报, 并上令牌行的能力与阻塞。 */
export function localState(core: Core, g: CtxGrant): AgentLocalState {
  const m = memOf(core).get(g.id) ?? {};
  const l = g.local ?? {};
  return { ...m, ...(l.caps ? { caps: l.caps } : {}), ...(l.blocked ? { blocked: l.blocked } : {}), ...(l.blockedAt ? { blockedAt: l.blockedAt } : {}) };
}

/** 此刻有没有 ctx listen 长连 (relay 副本与 Worker 代等长轮询的连接不算)。 */
export function localOnline(core: Core, gid: string): boolean {
  return (core.ctx.host?.getWebSockets(listenTag(gid)) ?? []).some((ws) => attOf(ws).relay !== true && attOf(ws).held !== true);
}

// DO 自动回 pong 的时刻 (ctx listen 每 25 秒 ping 一次, 不唤醒 DO); 测试桩与读副本没有这个方法
type BeatHost = { getWebSocketAutoResponseTimestamp?: (ws: WebSocket) => Date | null };

/** 最近一次心跳 (失联判定): listen 长连最近一次 ping, 连上的时刻与状态上报 (都记在内存 seen) 取最新; 一次都没有给 undefined。 */
export function localBeat(core: Core, gid: string): number | undefined {
  const host = core.ctx.host as (NonNullable<Core["ctx"]["host"]> & BeatHost) | null | undefined;
  const pings = (host?.getWebSockets(listenTag(gid)) ?? []).filter((ws) => attOf(ws).relay !== true && attOf(ws).held !== true).map((ws) => host?.getWebSocketAutoResponseTimestamp?.(ws)?.getTime() ?? 0);
  const at = Math.max(memOf(core).get(gid)?.seen ?? 0, ...pings);
  return at > 0 ? at : undefined;
}

/** listen 长连连上算一次心跳 (只改内存 seen)。 */
export function touchBeat(core: Core, gid: string, now = Date.now()): void {
  const m = memOf(core);
  m.set(gid, { ...(m.get(gid) ?? {}), seen: now });
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** 状态写回: 内存那份直接换; 能力, 阻塞或信箱变了才写一次令牌行。 */
export function saveLocal(core: Core, gid: string, s: AgentLocalState, inbox?: CtxGrantLocal["inbox"], room?: string): void {
  memOf(core).set(gid, { ...(s.working ? { working: s.working } : {}), ...(s.quota ? { quota: s.quota } : {}), ...(s.seen ? { seen: s.seen } : {}) });
  const cur = core.ctx.store.grant(gid);
  if (!cur) return;
  const was = cur.local ?? {};
  // 阻塞时记上报带的群 ("需要我" 点开去那里, #2544); 这次没带群就留上次的, 解除阻塞一起清
  const blockedRoom = s.blocked ? (room ?? was.blockedRoom) : undefined;
  const next: CtxGrantLocal = { ...(s.caps ? { caps: s.caps } : {}), ...(s.blocked ? { blocked: s.blocked, ...(s.blockedAt ? { blockedAt: s.blockedAt } : {}), ...(blockedRoom ? { blockedRoom } : {}) } : {}), ...((inbox ?? was.inbox)?.length ? { inbox: inbox ?? was.inbox } : {}) };
  if (!same(was, next)) core.ctx.store.update({ ...cur, local: next });
}

/** 切点 agent.local.status 的 core: 协议 applyStatus 并进状态, 能力补上颁发默认护栏。 */
export const statusCore = (x: { req: CtxStatusReq; prev: AgentLocalState }, now = Date.now()): { state: AgentLocalState } => ({ state: applyStatus(x.prev, x.req, now, AGENT_LOCAL_GUARD) });

/** 在线状态里的工作行 (两端成员栏与工作轨照它画): 有在干活或阻塞就亮, 都没有就清掉。 */
async function showIn(core: Core, g: CtxGrant, room: string, s: AgentLocalState, now: number): Promise<void> {
  const id = ctxSourceId(g.id);
  const work = localWork(s, localOnline(core, g.id), now);
  if (work) core.presence.typed(room, id, await botName(core, g, room), now, CTX_WORKING_TTL_S * SECOND_MS, work);
  else core.presence.sent(room, id, now);
}

/** POST /ctx/status: 本地 Agent 上报 working / blocked / caps / quota, ack 回执收到的指令; 要 read; 带 room (群可见) 时那个群的成员栏跟着显示。 */
export async function status(c: CtxReq): Promise<Response> {
  if (!c.grant.perms.includes("read")) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing("read"));
  const raw = ((await readJson(c.req)) ?? {}) as Record<string, unknown>;
  const room = typeof raw.room === "string" && raw.room ? raw.room : undefined;
  if (room && !new CtxReader(c.core, c.grant).sees(room)) throw roomDenied();
  const req = parseStatus(raw);
  if (typeof req === "string") throw bad(req);
  const now = Date.now();
  const g = c.core.ctx.store.grant(c.grant.id) ?? c.grant;
  const prev = localState(c.core, g);
  const { state } = await aop.run(c.core, "agent.local.status", { grant: g, req, prev }, async (x) => statusCore(x, now));
  const inbox = req.ack ? (g.local?.inbox ?? []).filter((f) => !req.ack!.includes(f.id)) : undefined;
  saveLocal(c.core, g.id, state, inbox, room);
  if (room) await showIn(c.core, g, room, state, now);
  return json({ ok: true, state, inbox: (inbox ?? g.local?.inbox ?? []).length } satisfies CtxStatusResult);
}

/** 旧 POST /ctx/working {on} 的兼容 (#2419): on:true 等价于 phase "working", on:false 清掉在干活; 只改内存。 */
export function workingCompat(core: Core, g: CtxGrant, on: boolean, now = Date.now()): void {
  const m = memOf(core);
  const cur = m.get(g.id) ?? {};
  if (on) m.set(g.id, { ...cur, working: cur.working ?? { phase: "working", ts: now }, seen: now });
  else m.set(g.id, { ...(cur.quota ? { quota: cur.quota } : {}), seen: now });
}
