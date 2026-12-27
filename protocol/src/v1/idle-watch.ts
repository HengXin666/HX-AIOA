// 无人干活与假状态对账 (#1783): 半小时 cron 扫进行中议题, 桥接与看板, 卡点只静音 @ 调度方 (切点 ctx.idle.scan / ctx.idle.alert)
export const IDLE_KINDS = ["idle", "pending", "board", "close"] as const;
export type CtxIdleKind = (typeof IDLE_KINDS)[number];
// key: 去重键 (同一卡点同一原因); to: 要 @ 的调度方 (ctx:<令牌 id>), 空的不送
export type CtxIdleItem = { key: string; kind: CtxIdleKind; room: string; topic?: number; to: string[]; text: string };
// noTo: 判出来但没有调度方可 @ 的卡点 (不送, 只进送达簿, #1918)
export type CtxIdleScan = { items: CtxIdleItem[]; idleAll: boolean; noTo?: CtxIdleItem[] };
// 送达簿 (#1918): 每轮对账送了哪个群, 消息 seq, @ 了谁 (名字), 含哪些卡点; 没送的写原因 (dedupe 3 小时内提醒过, no_dispatcher 没有调度方可 @)
export type CtxIdleSent = { room: string; seq: number; to: string[]; keys: string[] };
export type CtxIdleSkip = { key: string; room: string; topic?: number; why: "dedupe" | "no_dispatcher" };
// by: cron 或手动触发的令牌名; force: 手动触发跳过去重
export type CtxIdleRound = { at: number; by: string; force: boolean; items: number; sent: CtxIdleSent[]; skipped: CtxIdleSkip[] };
/** 送达簿留最近这么多轮 (半小时一轮, 约一天)。 */
export const IDLE_LOG_MAX = 48;
export const PATH_CTX_IDLE = "/api/v1/ctx/idle";
/** 议题无人干活或待报到这么久算卡住。 */
export const IDLE_AFTER_MS = 30 * 60_000;
/** 同一卡点 (同一原因) 这么久内不重复提醒。 */
export const IDLE_REPEAT_MS = 3 * 3_600_000;
/** 派活失败记录这么久内的算这次卡点的原因。 */
export const IDLE_FAIL_RECENT_MS = 24 * 3_600_000;
export const IDLE_SOURCE = { id: "system:idle", name: "调度提醒" } as const;
export const IDLE_ALL_TEXT = "现在没有任何 Agent 在干活。";
