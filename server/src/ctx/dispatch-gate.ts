import { BUDGET_OVER_LABEL, DISPATCH_EXIT_LABEL, DISPATCH_GATE_SOURCE, DISPATCH_PAUSED_TEXT, SETTING_DISPATCH_PAUSED, type CtxGateIn, type CtxGateOut, type CtxGrant } from "@hx-aioa/protocol";
import { messageInput } from "../api-events";
import { aop } from "../aop/run";
import type { Core } from "../core";
import { hintRoute } from "../rules/engine";
import { budgetOver } from "./budget";
import { syncBridge } from "./bridge-sync";

// 全局急停 (#2424 i4, 切点 ctx.dispatch.gate): 所有往 Agent 发东西的出口先过这里; 被拦的在群里留一条静音提示, 不静默丢
const ROUTE = hintRoute("quiet", DISPATCH_GATE_SOURCE.name);

/** 急停开着没有 (主人账号设置); 没有设置存储的核心 (只读工具, 单测替身) 按没开。 */
export const dispatchPaused = async (core: Core): Promise<boolean> => (typeof core.config?.settings === "function" ? (await core.config.settings())[SETTING_DISPATCH_PAUSED] : undefined) === true;

/** ctx.dispatch.gate 的 core: 急停开着一律拦; 议题预算已熔断 (#2424 i3) 拦这个议题的。 */
export const gateCore =
  (core: Core) =>
  async (x: CtxGateIn): Promise<CtxGateOut> => {
    if (await dispatchPaused(core)) return { pass: false, paused: true, reason: DISPATCH_PAUSED_TEXT };
    const over = await budgetOver(core, x.topic);
    if (over) return { pass: false, paused: false, reason: `议题 #${x.topic} 预算用完 (${BUDGET_OVER_LABEL[over]}), 未投递` };
    return { pass: true };
  };

/** 被拦的那一条: 以 "派活急停" 系统身份在群里发静音提示, 写明哪个出口, 发给谁。 */
async function gateNotice(core: Core, x: CtxGateIn, reason: string): Promise<void> {
  if (!x.room) return;
  const input = messageInput({ text: `${reason}: ${DISPATCH_EXIT_LABEL[x.exit]}${x.to ? ` → ${x.to}` : ""}${x.topic ? ` (议题 #${x.topic})` : ""}` });
  if (typeof input === "string") return;
  await core.pipeline.fromInput({ ...input, channel: x.room }, { source: { ...DISPATCH_GATE_SOURCE }, sourceInfo: null }, ROUTE);
}

/** 出口调它: 不放行时留提示并返回结论 (急停还是预算), 放行返回 null。 */
export async function gateOut(core: Core, x: CtxGateIn): Promise<Extract<CtxGateOut, { pass: false }> | null> {
  const out = await aop.run(core, "ctx.dispatch.gate", x, gateCore(core));
  if (out.pass) return null;
  await gateNotice(core, x, out.reason).catch((e: unknown) => console.warn("急停提示没发出:", e));
  return out;
}

/** 同 gateOut, 只要原因。 */
export const passGate = async (core: Core, x: CtxGateIn): Promise<string | null> => (await gateOut(core, x))?.reason ?? null;

// 群里 @ 转发被拦下的那条 (#2577): 投递状态按这里出 "已拦下" 而不是 "正在转发"; 接了网关的 (桥接) 落成一行 failed 转发行带 hold (#2605),
// 重启后投递状态照读这一行 (ctxStatus 原本就按主键读它, 不多读); 内存这份留给没接网关的与同一实例里的快路, 按令牌与 seq, 留到转发记录同样的一周
export type MentionHold = { paused: boolean; reason: string; at: number };
const holds = new Map<string, MentionHold>();
const holdKey = (gid: string, seq: number): string => `${gid}\n${seq}`;
export const HOLD_KEEP_MS = 7 * 86_400_000;
export function holdMention(gid: string, seq: number, h: MentionHold): void {
  for (const [k, v] of holds) if (v.at < h.at - HOLD_KEEP_MS) holds.delete(k);
  holds.set(holdKey(gid, seq), h);
}
export const mentionHold = (gid: string, seq: number): MentionHold | undefined => holds.get(holdKey(gid, seq));
/** 重发 (#2605) 前清掉内存这份, 再过门时重新判。 */
export const dropHold = (gid: string, seq: number): boolean => holds.delete(holdKey(gid, seq));

/** 拦下落库 (#2605): 桥接令牌记一行 failed 转发行, hold 写种类, 原因写门给的; 已有这条的转发行 (已转发过) 不盖。 */
async function persistHold(core: Core, g: CtxGrant, room: string, seq: number, h: MentionHold): Promise<void> {
  const store = core.ctx?.store;
  if (!store || !g.target || store.bridgeOf(g.id, seq)) return;
  store.bridge({ gid: g.id, seq, room, gateway: g.target.gateway, mid: "", state: "failed", reason: h.reason, at: h.at, done: h.at, hold: h.paused ? "paused" : "budget" });
  await syncBridge(core, store);
}

/** 群里 @ 转发 (mention.forward) 先过门: 拦下记一笔并推投递状态 (两端从 正在转发 换成 已拦下), 返回是否拦下。 */
export async function gateMention(core: Core, x: { grant: CtxGrant; channel: string; seq: number; by: string }): Promise<boolean> {
  const stop = await gateOut(core, { uid: x.grant.uid, exit: "mention.forward", by: x.by, room: x.channel, ...(x.grant.scope.kind === "room" && x.grant.scope.topic ? { topic: x.grant.scope.topic } : {}), to: x.grant.name });
  if (!stop) return false;
  const h = { paused: stop.paused, reason: stop.reason, at: Date.now() };
  holdMention(x.grant.id, x.seq, h);
  await persistHold(core, x.grant, x.channel, x.seq, h).catch((e: unknown) => console.warn("拦下记录没落库 (只在内存):", e));
  core.ctx?.told?.({ gid: x.grant.id, room: x.channel, seq: x.seq });
  return true;
}
