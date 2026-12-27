import { PATH_CTX } from "./ctx";

// 无人干活与假状态对账 (#1783): 半小时 cron 扫进行中议题, 桥接与看板, 卡点只静音 @ 调度方 (切点 ctx.idle.scan / ctx.idle.alert)
export const IDLE_KINDS = ["idle", "pending", "board", "close"] as const;
export type CtxIdleKind = (typeof IDLE_KINDS)[number];
// key: 去重键 (同一卡点同一原因); to: 要 @ 的调度方 (ctx:<令牌 id>), 空的不送
export type CtxIdleItem = { key: string; kind: CtxIdleKind; room: string; topic?: number; to: string[]; text: string };
export type CtxIdleScan = { items: CtxIdleItem[]; idleAll: boolean };
/** 议题无人干活或待报到这么久算卡住。 */
export const IDLE_AFTER_MS = 30 * 60_000;
/** 同一卡点 (同一原因) 这么久内不重复提醒。 */
export const IDLE_REPEAT_MS = 3 * 3_600_000;
/** 派活失败记录这么久内的算这次卡点的原因。 */
export const IDLE_FAIL_RECENT_MS = 24 * 3_600_000;
export const IDLE_SOURCE = { id: "system:idle", name: "调度提醒" } as const;
export const IDLE_ALL_TEXT = "现在没有任何 Agent 在干活。";
// #1853 d13: 每轮对账记一条 (DO KV), 看上一轮判了几条, 去重几条, 每群发给谁 (消息 seq) 或为什么没发; POST 带 force 立即跑一轮并忽略去重
export const PATH_CTX_IDLE = `${PATH_CTX}/idle`;
// to: 被 @ 的名字, toIds: ctx:<令牌 id>; 一群卡点多时分几条发, part 是第几条 (从 1 起)
export type CtxIdleSend = { room: string; part?: number; to: string[]; toIds: string[]; keys: string[]; sent: boolean; seq?: number; error?: string };
// items: 判出 (有调度方可 @) 的条数; skippedNoTo: 没调度方可 @ 被丢掉的; error: 判卡点本身失败
export type CtxIdleRun = { at: number; force?: true; items: number; byKind: Partial<Record<CtxIdleKind, number>>; due: number; deduped: number; skippedNoTo?: number; rooms: CtxIdleSend[]; error?: string };
export type CtxIdleRunReq = { force?: boolean };
export type CtxIdleLast = { run: CtxIdleRun | null };
