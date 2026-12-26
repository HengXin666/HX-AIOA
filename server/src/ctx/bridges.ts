import { ctxBridgeState, type CtxBridgeInfo, type CtxBridgeRow, type CtxBridges, type CtxGrant } from "@hx-aioa/protocol";
import { CODE_FORBIDDEN } from "../constants";
import { ApiFail, json } from "../http";
import { errCtxPermMissing } from "./constants";
import type { CtxReq } from "./route";

// 桥接 Agent 监控 (#998 片5): 有 dispatch 的令牌列出颁发人调度出去的桥接 Agent (没过期的), 状态按 ctxBridgeState 判; 只读, 不碰网关
const PERM = "dispatch";
const BRIDGE_KIND = "cloud-user";

const watched = (g: CtxGrant, now: number) => g.kind === BRIDGE_KIND && !!g.target && g.expires > now && g.scope.kind === "room";

/** 一把桥接令牌的监控行; last 是它最近一回合 (批量取好的)。 */
function bridgeInfo(g: CtxGrant, last: (CtxBridgeRow & { seq: number }) | null, now: number): CtxBridgeInfo | null {
  if (!g.target || g.scope.kind !== "room") return null;
  const { state, reason } = ctxBridgeState(g, last, now);
  const lastActive = Math.max(g.used ?? 0, g.joined ?? 0, g.delivered ?? 0, last?.at ?? 0, last?.done ?? 0);
  return { id: g.id, name: g.name, gateway: g.target.gateway, agentId: g.target.agentId, room: g.scope.channel, ...(g.scope.topic ? { topic: g.scope.topic } : {}), state, ...(reason ? { reason } : {}), ...(last ? { task: { seq: last.seq, at: last.at } } : {}), lastActive, expires: g.expires, ...(g.workspace ? {} : { noWorkspace: true as const }) };
}

export async function bridges(c: CtxReq): Promise<Response> {
  if (!c.grant.perms.includes(PERM)) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing(PERM));
  const now = Date.now();
  const mine = c.core.ctx.store.grants(c.grant.uid).filter((g) => watched(g, now));
  // #1199: 一条语句取完各自最近一回合, 不再每把令牌一条
  const last = c.core.ctx.store.bridgeLatestMany(mine.map((g) => g.id));
  const list = mine.flatMap((g) => bridgeInfo(g, last.get(g.id) ?? null, now) ?? []);
  list.sort((a, b) => b.lastActive - a.lastActive);
  return json({ bridges: list, now } satisfies CtxBridges);
}
