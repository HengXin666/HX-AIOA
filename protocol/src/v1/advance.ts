// 推进器与护栏 (#2424): 对账先推进 (前置都 done 的看板行自动派), 停滞指纹与单任务预算只按配置熔断, 全局急停管住所有往 Agent 发东西的出口
// 阈值 (停滞几次算, 预算默认值) 等量化报告 (#2420) 的分布再定: 没配就只记影子, 不判不拦

/** 推进器开关 (主人账号设置): shadow 只记 "本来会派给谁", on 真派; 没设按 shadow。 */
export const SETTING_ADVANCE_MODE = "ctx.advance.mode";
export const ADVANCE_MODES = ["shadow", "on"] as const;
export type CtxAdvanceMode = (typeof ADVANCE_MODES)[number];
export const ADVANCE_MODE_DEFAULT: CtxAdvanceMode = "shadow";
export const advanceModeOf = (v: unknown): CtxAdvanceMode => (v === "on" ? "on" : ADVANCE_MODE_DEFAULT);

/** 全局急停 (主人账号设置): 为真时所有派活出口都不投递, 各留一条 "已暂停, 未投递"。 */
export const SETTING_DISPATCH_PAUSED = "dispatch.paused";
export const PATH_CTX_PAUSE = "/api/v1/ctx/pause";
export const DISPATCH_PAUSED_TEXT = "已暂停, 未投递";
export const DISPATCH_GATE_SOURCE = { id: "system:dispatch-gate", name: "派活急停" } as const;
// 两端急停开关与总览提示条 (#2491): Web 与安卓逐字同一份 (安卓 proto/DispatchPause.kt 同文移植); 账号登录进不了 /ctx/*, 两端写主人设置, 与 PATH_CTX_PAUSE 同一个键, 同样推 settings 帧
export const DISPATCH_PAUSE_GROUP = "派活";
export const DISPATCH_PAUSE_LABEL = "暂停所有派活";
export const DISPATCH_PAUSE_HINT = `派活, 群里 @ 转发, 对账换人, 推进器都不投递, 被拦的各留一条 ${DISPATCH_PAUSED_TEXT}; 与 hxaioa ctx pause 同一个开关`;
export const DISPATCH_PAUSED_TITLE = "派活已暂停";
export const DISPATCH_PAUSED_NOTE = `Agent 收不到新活: 派活, 群里 @ 转发, 对账换人, 推进器都不投递, 被拦的各留一条 ${DISPATCH_PAUSED_TEXT}`;
export const DISPATCH_RESUME_LABEL = "恢复派活";
/** 切点: 总览顶部的暂停提示条, 外接令牌页的开关行。 */
export const POINT_DISPATCH_PAUSED = "ui.overview.dispatch-paused";
export const POINT_DISPATCH_PAUSE_ROW = "ui.settings.dispatch-pause";
/** 账号设置 → 是否暂停着; 只认 true (同服务端 dispatchPaused)。 */
export const dispatchPausedOf = (s: Readonly<Record<string, unknown>> | null | undefined): boolean => s?.[SETTING_DISPATCH_PAUSED] === true;
/** 开关写回设置的补丁: 关掉写 null 删键 (同 pauseSet)。 */
export const dispatchPausePatch = (on: boolean): Record<string, true | null> => ({ [SETTING_DISPATCH_PAUSED]: on ? true : null });
/** 往 Agent 发东西的出口; thread 留给协作线程 (#2425)。 */
export const DISPATCH_EXITS = ["dispatch.send", "dispatch.bridge", "mention.forward", "auto.swap", "advance.send", "thread"] as const;
export type DispatchExit = (typeof DISPATCH_EXITS)[number];
export const DISPATCH_EXIT_LABEL: Record<DispatchExit, string> = { "dispatch.send": "派活", "dispatch.bridge": "接入派活", "mention.forward": "群里 @ 转发", "auto.swap": "对账自动换人", "advance.send": "推进器派活", thread: "协作线程" };
// by: 发起方 (ctx:<令牌 id> 或 system:<名>); room / topic: 落在哪个群与议题, 被拦的提示发在这里, 预算也按议题查
export type CtxGateIn = { uid: string; exit: DispatchExit; by: string; room?: string; topic?: number; to?: string };
export type CtxGateOut = { pass: true } | { pass: false; paused: boolean; reason: string };

// 单任务预算 (#2424 i3): 议题卡字段 budget (#2423) 写了才熔断; 只给 turns 等某一项就只管那一项
export type TaskBudget = { turns?: number; tokens?: number; wallMs?: number };
// since: 第一次记花费的时刻 (墙钟从它算); over: 已熔断 (failed:budget) 的那一项
export type TaskSpent = { turns: number; tokens: number; since: number; over?: BudgetOver };
export const BUDGET_OVER = ["turns", "tokens", "wall"] as const;
export type BudgetOver = (typeof BUDGET_OVER)[number];
export type CtxBudgetVerdict = { ok: true } | { ok: false; over: BudgetOver };
export const BUDGET_OVER_LABEL: Record<BudgetOver, string> = { turns: "回合数", tokens: "token", wall: "墙钟时长" };
export const BUDGET_FAILED_STATE = "failed:budget";

/** ctx.budget.check 的 core: 写了的每一项比一次, 先超的那项为准。 */
export function budgetCheckCore(budget: TaskBudget | undefined, spent: TaskSpent, now: number): CtxBudgetVerdict {
  if (!budget) return { ok: true };
  if (budget.turns !== undefined && spent.turns >= budget.turns) return { ok: false, over: "turns" };
  if (budget.tokens !== undefined && spent.tokens >= budget.tokens) return { ok: false, over: "tokens" };
  if (budget.wallMs !== undefined && now - spent.since >= budget.wallMs) return { ok: false, over: "wall" };
  return { ok: true };
}

// 停滞指纹 (#2424 i2): 工作树 diff 哈希, 测试通过数, 工具调用序列哈希, 由心跳或检查点带上; 只在内存
export type StallPrint = { at: number; diffHash?: string; testsPassed?: number; toolSeq?: string };
// same: 末尾连续几次指纹完全一样 (含最后一次); after: 配了 "连续几次算停滞" 才判 stalled, 没配只给候选 (影子)
export type CtxStallVerdict = { stalled: boolean; candidate: boolean; same: number; why?: string };
/** 停滞判定的阈值 (主人账号设置, 整数): 连续这么多次指纹不变算停滞; 没设只记候选。 */
export const SETTING_STALL_AFTER = "ctx.stall.after";

const printKey = (p: StallPrint) => (p.diffHash === undefined && p.toolSeq === undefined ? "" : `${p.diffHash ?? ""}|${p.testsPassed ?? ""}|${p.toolSeq ?? ""}`);

/** ctx.stall.judge 的 core: 指纹缺失时不判 (时长兜底仍在对账里); 末尾指纹至少重复一次算候选, after 配了且够数才算停滞。 */
export function stallJudgeCore(prints: readonly StallPrint[], after?: number): CtxStallVerdict {
  const last = prints.at(-1);
  const key = last ? printKey(last) : "";
  if (!key) return { stalled: false, candidate: false, same: 0 };
  let same = 0;
  for (let i = prints.length - 1; i >= 0 && printKey(prints[i]!) === key; i--) same++;
  const candidate = same > 1;
  const stalled = candidate && after !== undefined && same >= after;
  return { stalled, candidate, same, ...(candidate ? { why: `指纹连续 ${same} 次不变 (diff 与工具调用都没变)` } : {}) };
}

// 推进器 (#2424 i1): 可派的看板行 (待开工, 前置都 done, 议题没有有效负责人租约, 不在等主人, 没超预算)
export type CtxAdvanceReady = { id: string; title: string; leadId: string; room: string; topic?: number; after: string[] };
export const ADVANCE_HOLD = ["after", "lease", "wait", "budget", "room"] as const;
export type AdvanceHold = (typeof ADVANCE_HOLD)[number];
export type CtxAdvancePlan = { ready: CtxAdvanceReady[]; held: { id: string; why: AdvanceHold }[] };
// outcome: would 影子里本来会派, sent 派出去了, no_agent 没有可派的人, paused 急停拦下, failed 发了没成
// local (#2492): 可派的本地 Agent 里本来会派给谁 (名字); 不论开关都只记不派 (真派给本地等 L3 线程与 L0 报告), outcome 只算网关 Agent
export type CtxAdvanced = { id: string; title: string; room: string; topic?: number; to?: string; local?: string; outcome: "would" | "sent" | "no_agent" | "paused" | "failed"; err?: string };
// 对账日志里的推进段: mode 这一轮的开关, stall 停滞候选 (影子), budget 这一轮熔断的议题
export type CtxAdvanceRound = { mode: CtxAdvanceMode; advanced: CtxAdvanced[]; stall?: { who: string; same: number; stalled: boolean }[]; budget?: { topic: number; over: BudgetOver }[] };
export const ADVANCE_SOURCE = { id: "system:advance", name: "推进器" } as const;
export const advanceSentText = (title: string, to: string, after: string[]): string => `已派「${title}」给 ${to}${after.length ? ` (因为前置 ${after.map((x) => `「${x}」`).join(" ")} 已完成)` : ""}`;
