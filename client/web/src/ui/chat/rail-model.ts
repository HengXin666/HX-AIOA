import { cloudQuotaStopped, ctxOnlineOf, ctxWorkOf, type CtxChatBot, type CtxOnline, type PresenceEntry } from "@hx-aioa/protocol";
import type { KitBadge } from "../kit/rows";
import { invalidateQuota } from "../cloudagent/quotaBus";

// 群右栏 Agent 行的纯逻辑 (#861): 在线判定换成徽标, 额度跟着回合落定失效 (#1495 回合开始不算); 自测 rail.check.ts
type Pres = { listening: readonly PresenceEntry[]; typing: readonly PresenceEntry[] };
export type QuotaKey = { gw: string; id: string };

/** 右栏一个 Agent 现在算哪种 (判定是协议 ctxOnlineOf): typing 里的工作状态, 长连在听, 桥接 Agent 的网关连通, 工作区不通 (#2024, 服务端给的 ws)。 */
export const botOnline = (b: Pick<CtxChatBot, "id" | "reach" | "ws" | "relink">, pres: Pres, now: number): CtxOnline =>
  ctxOnlineOf({ typing: pres.typing.find((p) => p.id === b.id), listening: pres.listening.some((p) => p.id === b.id), reach: b.reach, ws: b.ws, relink: b.relink }, now);

const TONE = { working: "primary", standby: "success", offline: "muted", relink: "warning" } as const;
export const onlineBadge = (o: CtxOnline): KitBadge => ({ text: o.label, tone: TONE[o.state], ...(o.state === "working" ? { live: true } : {}) });
/** 次行接在后面的原因: 离线 (连不上网关, 出口被拦, 工作区不通) 与需重接 (#2415) 才写。 */
export const onlineNote = (o: CtxOnline): string => ((o.state === "offline" || o.state === "relink") && o.reason ? o.reason : "");

export const botQuotaKey = (b: CtxChatBot): QuotaKey | undefined => (b.joined && b.target?.accountId ? { gw: b.target.gateway, id: b.target.accountId } : undefined);
/** 只查我接入的: 网关账号是接入人的, 别人查会被拒, 也不该看到 */
export const railQuotaKeys = (bots: readonly CtxChatBot[], me: string | undefined): QuotaKey[] => bots.flatMap((b) => (b.issuer.id === me ? (botQuotaKey(b) ?? []) : []));

/** 在线状态里在干活的 Agent id (回合开始 / 落定看它的变化)。 */
export const workingIds = (typing: readonly PresenceEntry[], now: number): string[] => typing.filter((p) => ctxWorkOf(p, now).state === "working").map((p) => p.id).sort();

/** 回合落定时, 我接入的那几个的额度失效重取 (#1495 回合开始还没花额度, 不算); 返回失效了哪些账号。 */
export function touchRailQuota(bots: readonly CtxChatBot[], me: string | undefined, before: readonly string[], after: readonly string[], drop = invalidateQuota): QuotaKey[] {
  const hit = new Set(cloudQuotaStopped(before, after));
  const keys = railQuotaKeys(bots.filter((b) => hit.has(b.id)), me);
  for (const k of keys) drop(k.gw, k.id);
  return keys;
}
