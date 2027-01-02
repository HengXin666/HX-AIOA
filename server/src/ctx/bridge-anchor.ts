import { AGENT_KIND_CAPS, type CtxGrant } from "@hx-aioa/protocol";
import { CODE_CONFLICT } from "../constants";
import type { Core } from "../core";
import { ApiFail } from "../http";
import { CURRENT_SESSION } from "./bridge-init";
import { refusedAt, refusedOf } from "./dispatch-fail";
import { revokeGrant } from "./grant-points";

// #2107 (议题 #29147 P0): 直送过接入说明的桥接, 活只进接入说明 (agent-connect-deliver) 送到的那个上游对话 (anchor);
// 新开的或别的对话只收得到 agent-init + 转述, Agent 当外部派单拒接, 一律不发
export const WHY_LOST = "接入说明送到的对话已不在 (老接入换过议题或回过群)";
export const WHY_NEW = "要新开对话 (改了网关账号, 工作流新开对话, 或复用进新议题)";
export const WHY_OTHER = "要进的不是接入说明送到的对话";
export const WHY_REFUSED = "它在这把接入上拒接过";
export const WHY_TOPIC = "复用进别的议题要新开会话";
// 给调度方 (Agent, 经 ctx dispatch 的 409) 看的; 给人看的 (投递状态, 回合卡) 用 OFF_ANCHOR_HUMAN, 不写命令 (#2415)
export const ERR_OFF_ANCHOR = (why: string) =>
  `这把接入不能用: ${why}; 那个对话没收过接入说明, Agent 会当外部派单拒接。这次没有发出去, 已标成需重接: 调度方重新 hxaioa ctx dispatch 它 (自动收回旧接入, 新开会话直送接入说明), 或接入人在管理里重置接入`;
export const OFF_ANCHOR_HUMAN = (why: string) => `这把接入不能用: ${why}; 这次没有发出去, 已标成需重接, 点 "重接" 或在管理里重置接入后再发`;

type To = { accountId?: string; projectId?: string };
/** 上游对话的键: 有对话用它, 只给账号是新开 (空), 都没有是 Agent 当前对话。 */
export const keyOf = (to: To): string => to.projectId ?? (to.accountId ? "" : CURRENT_SESSION);

/** 接入说明送到的对话: 直送 / 重置时记 anchor; 之前的令牌按 inits 第一项 (#2062 起直送时写), 再按接入目标推; 没直送过 (复制提示词接入) 不知道, 给 undefined。 */
export function anchorOf(g: CtxGrant): string | undefined {
  if (!g.delivered) return undefined;
  if (g.anchor !== undefined) return g.anchor;
  return g.inits?.[0] ?? g.target?.projectId ?? (g.target?.accountId ? undefined : CURRENT_SESSION);
}

/** 接入说明送到的那个对话作为送活目标; 丢了的给只带账号 (新开), 交给 assertAnchored 拦。 */
export function anchorTo(g: CtxGrant): To {
  const a = anchorOf(g), accountId = g.target?.accountId;
  if (a === CURRENT_SESSION) return {};
  return { ...(accountId ? { accountId } : {}), ...(a ? { projectId: a } : {}) };
}

/** 守这条规矩的令牌: 群范围的桥接 (调度接进群 / 议题), 直送过接入说明。范围令牌每群一个对话 (#723) 与复制提示词接入的不在内。 */
export const anchored = (g: CtxGrant): boolean => g.scope.kind === "room" && !!g.target && !!g.delivered && AGENT_KIND_CAPS[g.kind].bridged;

/** 这次送活进 key 这个对话行不行: 不守规矩的令牌或进的就是 anchor 给 ""; 否则给原因。 */
export function offAnchor(g: CtxGrant, key: string): string {
  if (g.stale) return g.stale.why;
  if (!anchored(g)) return "";
  const a = anchorOf(g);
  if (a === undefined) return WHY_LOST;
  return key === a ? "" : key ? WHY_OTHER : WHY_NEW;
}

/** 标成需重接 (存量污染接入的批量标记也走这里); 标过的不重写。 */
export function markStale(core: Core, gid: string, why: string, now = Date.now()): void {
  const cur = core.ctx.store.grant(gid);
  if (cur && !cur.stale) core.ctx.store.update({ ...cur, stale: { at: now, why } });
}

/** 送活被硬拦 (409, 一个字没发): message 给调度方; 桥接回合按 human 记失败原因 (人话, 不带命令, #2415)。 */
export class OffAnchor extends ApiFail {
  constructor(why: string, readonly human = OFF_ANCHOR_HUMAN(why)) {
    super(409, CODE_CONFLICT, ERR_OFF_ANCHOR(why));
  }
}
export const offAnchorReason = (e: unknown): string | undefined => (e instanceof OffAnchor ? e.human : undefined);

/** 送活前的硬拦: 进的不是接入说明送到的对话就标需重接并抛 OffAnchor, 一个字都不发。 */
export function assertAnchored(core: Core, g: CtxGrant, to: To): void {
  const why = offAnchor(core.ctx.store.grant(g.id) ?? g, keyOf(to));
  if (!why) return;
  markStale(core, g.id, why);
  throw new OffAnchor(why);
}

/** 这把接入为什么不能再用 (批量体检): 标过需重接, 接入说明的对话丢了或不是现在的对话, 或它在这把接入上拒接过; 能用给 ""。 */
export function staleWhy(core: Core, g: CtxGrant): string {
  if (g.stale) return g.stale.why;
  if (!anchored(g)) return "";
  const a = anchorOf(g);
  if (a === undefined) return WHY_LOST;
  if (g.target!.projectId !== undefined && g.target!.projectId !== a) return WHY_OTHER;
  const r = refusedAt(refusedOf(core, g.uid), g.target!.gateway, g.target!.agentId);
  return r && r.at >= g.delivered! ? WHY_REFUSED : "";
}

export type StaleRow = { id: string; name: string; agentId: string; gateway: string; room: string; topic?: number; why: string; revoked?: boolean };

/** 存量污染接入批量体检 (#2107): 颁发人没过期的群范围桥接逐把判; list 只列不写, mark 标需重接, revoke 标完一并收回 (回合真在跑的不动)。 */
export async function sweepStale(core: Core, uid: string, mode: "list" | "mark" | "revoke", busy: (g: CtxGrant) => boolean, now = Date.now()): Promise<StaleRow[]> {
  const out: StaleRow[] = [];
  for (const g of core.ctx.store.grants(uid)) {
    if (g.expires <= now || g.scope.kind !== "room") continue;
    const why = staleWhy(core, g);
    if (!why) continue;
    if (mode !== "list") markStale(core, g.id, why, now);
    const gone = mode === "revoke" && !busy(g) ? (await revokeGrant(core, g, "revoke")).revoked : undefined;
    out.push({ id: g.id, name: g.name, agentId: g.target!.agentId, gateway: g.target!.gateway, room: g.scope.channel, ...(g.scope.topic !== undefined ? { topic: g.scope.topic } : {}), why, ...(gone !== undefined ? { revoked: gone } : {}) });
  }
  return out;
}
