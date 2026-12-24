import type { CtxBridgeState } from "./ctx-bridges";

// 人员池 (#1251): Agent 都是通用的, 派活先复用已接入且桥接空闲的; 一行同时看清它在哪个议题, 在干什么, 额度

/** 一个网关 Agent 现有的桥接令牌 (同一 Agent 有多把时取在跑的, 否则最近活动的)。 */
export type CtxAgentBridge = { id: string; name: string; room: string; topic?: number; state: CtxBridgeState; reason?: string; lastActive: number };
/** 复用回执: 原来在哪个议题 (在群里待命时没有)。 */
export type CtxBridgeReused = { from?: number };

/** 桥接上这些状态的不能派: 在跑, 待报到, 超时没回, 异常 (后两种交给 ctx swap)。 */
export const POOL_BLOCKED: readonly CtxBridgeState[] = ["working", "pending", "timeout", "error"];
/** 在干活: 有回合在跑或待报到, 算忙。 */
export const POOL_WORKING: readonly CtxBridgeState[] = ["working", "pending"];

export const bridgeBlocked = (b: CtxAgentBridge | undefined): boolean => !!b && POOL_BLOCKED.includes(b.state);
export const bridgeWorking = (b: CtxAgentBridge | undefined): boolean => !!b && POOL_WORKING.includes(b.state);

/** 复用不铸新令牌时, 令牌至少还要剩这么久, 否则照旧接新的。 */
export const POOL_REUSE_MIN_LEFT_MS = 3_600_000;
export const POOL_ERR_BUSY = (name: string, topic?: number) => `${name} 正在${topic ? `议题 #${topic}` : "群里"}干活, 换空闲的 (hxaioa ctx pool)`;
