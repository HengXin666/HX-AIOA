// Hub 检测与升级 (#2421, 子项 L5): 对账同一轮读协作线程与议题账本, 判乒乓 / 等待环 / 超轮 / 超 reply_by / 租约过期, 先升级给总调度, 再进 "需要你看"
// 线程与账本只取检测要读的几个字段, 名字与形状照 L3 #2425 (Thread, ThreadMsg) 与 L2 #2423 (TopicOwner, state, delivery, acceptance); 由服务端 server/src/ctx/hub-snap.ts 从真数据压成这份快照
export const HUB_KINDS = ["pingpong", "wait_cycle", "over_rounds", "reply_late", "lease_expired"] as const;
export type HubKind = (typeof HUB_KINDS)[number];
export const HUB_KIND_LABEL: Record<HubKind, string> = { pingpong: "来回打转", wait_cycle: "互相等", over_rounds: "轮数超限", reply_late: "过了最晚回复时间", lease_expired: "负责人租约过期" };

export type HubMsgKind = "request" | "ack" | "question" | "answer" | "progress" | "result" | "accept" | "reject" | "escalate";
// reply_by 只有 request / question 带: 最晚回复时刻 (毫秒); text 是 question 正文与 answer / result 摘要
export type HubMsg = { seq: number; kind: HubMsgKind; from: string; at: number; text?: string; reply_by?: number };
// from 发起方, to 接收方 (ctx:<令牌 id>); round 线程轮数 (L3 的 Thread.round); 结了的线程 (accepted / rejected / closed) 不进快照
export type HubThread = { id: string; topic: number; room: string; from: string; to: string; round: number; msgs: HubMsg[] };
// 议题账本: 检测只比 "变没变", 由服务端把 L2 的 state + delivery[] + acceptance[].passes 压成 sig; owner 是 L2 的负责人租约, lease 为到期时刻
export type HubLedger = { topic: number; room: string; sig: string; owner?: { id: string; lease: number; parent?: string } };
// 本地 Agent 上报的阻塞依赖 (L4 #2419 blocked{dep}): who 在等 on, 等待环里算一条边
export type HubBlocked = { who: string; on: string; topic?: number };
// hop 超限 (#2421 现状 1): 机器人接力超过 CTX_HOP_MAX 不再静默丢, 记一条交对账, 判成 over_rounds
export type HubHop = { room: string; seq: number; topic?: number; hop: number; from: string; to: string; at: number };
// sigs: 每条线程按 seq 记的账本 sig (线程消息落库时议题账本的样子), 乒乓的 "账本没变" 读它
export type HubSnapshot = { threads: HubThread[]; ledgers: HubLedger[]; blocked: HubBlocked[]; hops?: HubHop[]; sigs?: Record<string, Record<number, string>> };
// evidence: 命中的事实 (谁和谁, 第几轮, 哪个问题), 送达簿与升级正文直接用; measure: 量到的数 (轮数, 重复次数), 影子期攒着给阈值报告对照
export type HubHit = { kind: HubKind; key: string; room: string; topic?: number; thread?: string; parties: string[]; evidence: string; measure?: number };

// 阈值 (#2421): 一律取 L0 #2420 的分布报告, 报告前全部留空, HUB_LIMITS_REPORT 为 null 时检测器只记命中, 不升级
// pingpong: 同一问题指纹重复几次算乒乓; still: 连续几轮 progress / answer 账本不变算乒乓; rounds: 线程轮数上限; escalateAfter: 总调度多久没解决就进 "需要你看" (毫秒)
export type HubLimits = { pingpong?: number; still?: number; rounds?: number; escalateAfter?: number };
export const HUB_LIMITS: HubLimits = {};
/** 阈值出处: L0 报告的路径 (docs/research/entries/...); null 即影子期。 */
export const HUB_LIMITS_REPORT: string | null = null;
/** 影子期: 阈值报告还没出, 检测只记不升级。 */
export const hubShadow = (report: string | null = HUB_LIMITS_REPORT): boolean => report === null;

// 升级链: 第一级在线程里 escalate 给总调度, 第二级进主人的 "需要你看" (进度卡 blocked)
export const HUB_LEVELS = [1, 2] as const;
export type HubLevel = (typeof HUB_LEVELS)[number];
// 双方立场: 各取自己最后一条 answer / result 的摘要
export type HubStance = { who: string; text: string };
export type HubOption = { id: string; label: string };
export type HubEscalation = { level: HubLevel; to: string[]; text: string; stances: HubStance[]; options: HubOption[] };
/** 送达簿里一条影子命中: 本该升级到第几级, 证据。 */
export type HubShadowHit = { key: string; kind: HubKind; room: string; topic?: number; thread?: string; level: HubLevel; evidence: string; measure?: number };
