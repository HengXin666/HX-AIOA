import { TURN_CONV_TITLE, TURN_LIVE, TURN_STATE_LABEL, turnOffline, turnTook, TURN_OFFLINE_LABEL, type MsgCard, type MsgCardStep } from "./chat-ext";
import type { MsgCardAsk, MsgCardPlan, MsgCardPlanItem } from "./msg-card-run";
import type { ViewTone } from "./plugin-view";
import { turnStepKind, turnStepLines, turnStepLive, type TurnStepLine } from "./turn-verbs";

// 回合块的显示模型 (切点 ui.message.card 的 core 用它, 设计 v5 turn 方案 A): 一张回合卡 -> 状态, 此刻在做什么, 可见步骤行, 计划清单, 等批准请求, 收起后的摘要;
// 两端只照它画 (同一份样例 protocol/fixtures/msg-card/run.json), 不自己推。实时步骤由切点 agent.turn.steps (网关映射的 core) 写进卡
export const TURN_STEPS_POINT = "agent.turn.steps";
export const TURN_PHASES = ["queued", "going", "ask", "done", "error"] as const;
export type TurnPhase = (typeof TURN_PHASES)[number];
// 进行中只露最近几行步骤, 更早的收成 "前面 N 步"
export const TURN_RUN_SHOW = 4;
// 没有待办工具时, 至少这么多个子任务才派生清单 (一个子任务不成清单)
export const TURN_PLAN_MIN_DISPATCH = 2;
// 主人定 v1: 等批准只给这句 + 看对话, 不在群里就地批
export const TURN_ASK_TEXT = "需要你在 Hark 里批准";
export const TURN_ASK_LABEL = "等你批准";
export const TURN_QUEUED_LABEL = "排队中";
const QUEUED = new RegExp(`^${TURN_QUEUED_LABEL}`);
const PHASE_TONE: Record<TurnPhase, ViewTone> = { queued: "default", going: "primary", ask: "warning", done: "success", error: "danger" };

export type TurnRunPlan = { items: MsgCardPlanItem[]; src: MsgCardPlan["src"]; done: number; total: number; label: string };
export type TurnRunAsk = { title: string; who?: string; why?: string; text: string; action: string };
export type TurnRunView = {
  phase: TurnPhase;
  status: string;
  tone: ViewTone;
  live: string;
  lines: TurnStepLine[];
  hidden: number;
  nStep: number;
  plan: TurnRunPlan | null;
  ask: TurnRunAsk | null;
  insBy: string[];
  took?: number;
  summary: string;
  collapsed: boolean;
};

const steps = (card: Pick<MsgCard, "parts">): MsgCardStep[] => card.parts.flatMap((p) => (p.type === "steps" ? p.steps : []));

/** 计划清单: 卡上有 plan 用它; 没有时子任务 (kind agent, 不算子任务里的子步骤) 够 TURN_PLAN_MIN_DISPATCH 个就各算一项; 都没有为 null。 */
export function turnPlanOf(card: Pick<MsgCard, "parts" | "plan">): MsgCardPlan | null {
  if (card.plan?.items.length) return card.plan;
  const subs = steps(card).filter((s) => turnStepKind(s) === "agent" && !s.parent);
  if (subs.length < TURN_PLAN_MIN_DISPATCH) return null;
  return { src: "dispatch", items: subs.map((s) => ({ text: s.summary ?? s.name, state: s.status === "running" ? "now" : s.status === "error" ? "err" : "done" })) };
}

/** 清单计数: "2/4 项完成"。 */
export function turnPlanCount(plan: MsgCardPlan): TurnRunPlan {
  const done = plan.items.filter((x) => x.state === "done").length;
  return { ...plan, done, total: plan.items.length, label: `${done}/${plan.items.length} 项完成` };
}

/** 收起后的一行: "已处理 9 步 · 5/5 项 · 用时 2 分 39 秒 · 含 林 的补充"; 没有的段不写。 */
export function turnRunSummary(nStep: number, plan: TurnRunPlan | null, took: number | undefined, insBy: readonly string[]): string {
  return [nStep ? `已处理 ${nStep} 步` : "", plan ? `${plan.done}/${plan.total} 项` : "", took === undefined ? "" : `用时 ${turnTook(took)}`, insBy.length ? `含 ${insBy.join(", ")} 的补充` : ""].filter(Boolean).join(" · ");
}

const askView = (a: MsgCardAsk): TurnRunAsk => ({ title: a.title, ...(a.who ? { who: a.who } : {}), ...(a.why ? { why: a.why } : {}), text: TURN_ASK_TEXT, action: TURN_CONV_TITLE });

/**
 * 回合卡 -> 回合块显示模型 (纯函数)。phase: 落定看 state; 进行中有 ask 是等批准, 还没有内容且动态是 "排队中…" 是排队, 否则工作中。
 * 步骤行按 turnStepLines 收拢 (有计划清单时待办工具那步不进行); 进行中只露最近 TURN_RUN_SHOW 行 (all 全露), 出错全露不收, 完成 collapsed。
 * live: 进行中最后一个 running 的步骤写 "正在执行 X", 没有时用卡上的动态 (默认那句 "还在继续" 不算); 等批准时为空。
 */
export function turnRunView(card: MsgCard, opt: { all?: boolean } = {}): TurnRunView {
  const settled = card.state !== "going";
  const plan0 = turnPlanOf(card);
  const plan = plan0 ? turnPlanCount(plan0) : null;
  const all = steps(card);
  const shown = plan0?.src === "todo" ? all.filter((s) => turnStepKind(s) !== "plan") : all;
  const lines = turnStepLines(shown);
  const content = card.parts.some((p) => p.type !== "note");
  const ask = !settled && card.ask ? askView(card.ask) : null;
  const live0 = card.face?.live ?? "";
  const phase: TurnPhase = settled ? card.state as TurnPhase : ask ? "ask" : !content && QUEUED.test(live0) ? "queued" : "going";
  const running = settled ? undefined : [...shown].reverse().find((s) => s.status === "running");
  const live = settled || phase === "ask" ? "" : running ? turnStepLive(running) : live0 === TURN_LIVE ? "" : live0;
  const cut = settled || opt.all ? 0 : Math.max(0, lines.length - TURN_RUN_SHOW);
  const insBy = [...new Set(card.parts.flatMap((p) => (p.type === "note" && p.ins && p.by ? [p.by] : [])))];
  const took = card.face?.end !== undefined ? card.face.end - card.face.at : undefined;
  const label = phase === "ask" ? TURN_ASK_LABEL : phase === "queued" ? TURN_QUEUED_LABEL : turnOffline(card) ? TURN_OFFLINE_LABEL : TURN_STATE_LABEL[card.state];
  const nStep = shown.length;
  return {
    phase, status: label, tone: PHASE_TONE[phase], live, lines: lines.slice(cut), hidden: cut, nStep, plan, ask, insBy,
    ...(took === undefined ? {} : { took }),
    summary: turnRunSummary(nStep, plan, took, insBy),
    collapsed: card.state === "done",
  };
}
