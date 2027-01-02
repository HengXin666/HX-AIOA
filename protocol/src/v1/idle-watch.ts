import type { CtxAdvanceRound } from "./advance";
import type { LocalBeat, LocalSwapShadow } from "./agent-local";
import type { DispatchFailKind } from "./dispatch-fail";

// 无人干活与假状态对账 (#1783): 半小时 cron 扫进行中议题, 桥接与看板, 卡点只静音 @ 调度方 (切点 ctx.idle.scan / ctx.idle.alert)
// wait (#27783, #2423 起只读议题 state): wait_owner / wait_external 的议题单列, 不算卡点, 不 @ 人, 不列可点名
import { HUB_KINDS, type HubEscalation, type HubShadowHit } from "./hub-detect";
// Hub 检测 (#2421) 的五种卡点并进同一张表: 乒乓, 等待环, 超轮, 超 reply_by, 租约过期
export const IDLE_KINDS = ["idle", "pending", "board", "close", "wait", ...HUB_KINDS] as const;
export type CtxIdleKind = (typeof IDLE_KINDS)[number];
// key: 去重键 (同一卡点同一原因); to: 要 @ 的调度方 (ctx:<令牌 id>), 空的不送
// hub (#2421): Hub 检测的卡点带升级级别, 双方立场与推荐选项
export type CtxIdleItem = { key: string; kind: CtxIdleKind; room: string; topic?: number; thread?: string; to: string[]; text: string; hub?: Omit<HubEscalation, "to" | "text"> };
// noTo: 判出来但没有调度方可 @ 的卡点 (不送, 只进送达簿, #1918); stale: 这一轮没 @ 的失效身份 (#28936)
export type CtxIdleScan = { items: CtxIdleItem[]; idleAll: boolean; noTo?: CtxIdleItem[]; stale?: CtxIdleStale[]; shadow?: HubShadowHit[] };
// 失效身份 (#28936): 要 @ 的调度方 gone 令牌过期或已收回, superseded 同一网关 Agent 已换新令牌 (改 @ 新的), deaf 收不到调度提醒的 @ (没报到, 只读, 不收主人的 @), dormant 一天没用过令牌
export const IDLE_STALE_WHY = ["gone", "superseded", "deaf", "dormant"] as const;
export type CtxIdleStaleWhy = (typeof IDLE_STALE_WHY)[number];
// from / to: 判定里是 ctx:<令牌 id>, 送达簿里是名字; to 只有 superseded 有
export type CtxIdleStale = { from: string; to?: string; why: CtxIdleStaleWhy };
/** 调度方令牌这么久没用过算失效, 不再 @ (#28936)。 */
export const IDLE_DORMANT_MS = 24 * 3_600_000;
// 送达簿 (#1918): 每轮对账送了哪个群, 消息 seq, @ 了谁 (名字), 含哪些卡点; 没送的写原因 (dedupe 卡点没变且 6 小时内提醒过, no_dispatcher 没有调度方可 @, failed 发了没送出, err 是原因, #1853)
// thread: Hub 第一级在协作线程里发 escalate 送出的 (#2421 ②), 不进群消息
export type CtxIdleSent = { room: string; seq: number; to: string[]; keys: string[]; thread?: string };
export type CtxIdleSkip = { key: string; room: string; topic?: number; why: "dedupe" | "no_dispatcher" | "failed"; err?: string };
// by: cron 或手动触发的令牌名; force: 手动触发跳过去重
// stale (#28936): 这一轮因失效没 @ 的身份 (名字), 换成了谁; shadow (#2421): 影子期 Hub 检测的命中, 只记不送; advance (#2424): 对账前那轮推进 (影子里本来会派给谁), 停滞候选与预算熔断
// topicShadow (#2423 影子模式, 与 #2421 Hub 的 shadow 分开存, 阈值等 L0 #2420 报告): lease 是负责人租约本该到期交回的议题; progress 是每个议题距上次真进展多久 (毫秒), 只记不判
export type CtxIdleShadow = { lease: { topic: number; owner: string; to?: string; over: number }[]; progress: { topic: number; age: number }[] };
// localSwap / localFails (#2492, L4 影子): 这一轮本地 Agent 本该换的记录, 按派活没接成分类的计数; 落在送达簿, DO 回收不丢
// localBeats (失联判定, 影子): 这一轮各本地令牌离最近心跳多久, 配了 ctx.local.lost.after 时超时的带 lost; 给 L0 定阈值
export type CtxIdleRound = { at: number; by: string; force: boolean; items: number; sent: CtxIdleSent[]; skipped: CtxIdleSkip[]; stale?: CtxIdleStale[]; shadow?: HubShadowHit[]; topicShadow?: CtxIdleShadow; advance?: CtxAdvanceRound; localSwap?: LocalSwapShadow[]; localFails?: Partial<Record<DispatchFailKind, number>>; localBeats?: LocalBeat[] };
/** 送达簿留最近这么多轮 (半小时一轮, 约一天)。 */
export const IDLE_LOG_MAX = 48;
export const PATH_CTX_IDLE = "/api/v1/ctx/idle";
/** 议题无人干活或待报到这么久算卡住。 */
export const IDLE_AFTER_MS = 30 * 60_000;
/** 同一卡点 (同一原因) 一直没变时的保底再提醒间隔 (#2299 D26: 没变不叫醒, 6 小时保底)。 */
export const IDLE_REPEAT_MS = 6 * 3_600_000;
/** 派活失败记录这么久内的算这次卡点的原因。 */
export const IDLE_FAIL_RECENT_MS = 24 * 3_600_000;
export const IDLE_SOURCE = { id: "system:idle", name: "调度提醒" } as const;
export const IDLE_ALL_TEXT = "现在没有任何 Agent 在干活。";
/** 等主人的两类 (#27783): review 评审 / 决策 / 点头; external 主人本人的外部动作 (如注册 OAuth 应用)。 */
export const IDLE_WAIT_KINDS = ["review", "external"] as const;
export type CtxIdleWait = (typeof IDLE_WAIT_KINDS)[number];
export const IDLE_WAIT_LABEL: Record<CtxIdleWait, string> = { review: "评审", external: "本人动作" };
/** 提醒里等主人那一段的标题。 */
export const idleWaitHead = (owner: string): string => `等 ${owner} 评审或本人动作 (不算停滞, 不用派活):`;
