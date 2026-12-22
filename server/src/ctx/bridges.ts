import { ctxBridgeState, type CtxBridgeInfo, type CtxBridges, type CtxGrant } from "@hx-aioa/protocol";
import { CODE_FORBIDDEN } from "../constants";
import type { Core } from "../core";
import { ApiFail, json } from "../http";
import { errCtxPermMissing } from "./constants";
import type { CtxReq } from "./route";

// 桥接 Agent 监控 (#998 片5): 有 dispatch 的令牌列出颁发人调度出去的桥接 Agent (没过期的), 状态按 ctxBridgeState 判; 只读, 不碰网关
const PERM = "dispatch";
const BRIDGE_KIND = "cloud-user";

/** 一把桥接令牌的监控行。 */
export function bridgeInfo(core: Core, g: CtxGrant, now: number): CtxBridgeInfo | null {
  if (g.kind !== BRIDGE_KIND || !g.target || g.expires <= now || g.scope.kind !== "room") return null;
  const last = core.ctx.store.bridgeLatest(g.id);
  const { state, reason } = ctxBridgeState(g, last, now);
  const lastActive = Math.max(g.used ?? 0, g.joined ?? 0, g.delivered ?? 0, last?.at ?? 0, last?.done ?? 0);
  return { id: g.id, name: g.name, gateway: g.target.gateway, agentId: g.target.agentId, room: g.scope.channel, ...(g.scope.topic ? { topic: g.scope.topic } : {}), state, ...(reason ? { reason } : {}), ...(last ? { task: { seq: last.seq, at: last.at } } : {}), lastActive, expires: g.expires };
}

export async function bridges(c: CtxReq): Promise<Response> {
  if (!c.grant.perms.includes(PERM)) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing(PERM));
  const now = Date.now();
  const list = c.core.ctx.store.grants(c.grant.uid).flatMap((g) => bridgeInfo(c.core, g, now) ?? []);
  list.sort((a, b) => b.lastActive - a.lastActive);
  return json({ bridges: list, now } satisfies CtxBridges);
}
