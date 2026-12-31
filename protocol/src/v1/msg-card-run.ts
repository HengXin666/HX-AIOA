import type { MsgCardPart, MsgCardStep, MsgCardState } from "./chat-ext";

// 回合过程字段 (#687 续, 设计 v5 turn 第 6 节): 步骤的 id / 种类 / 细节, 卡上的计划清单与等批准请求, 以及按 id 增改步骤的实时更新;
// 老卡没有这些字段照旧画。服务端改卡时写, 两端只读 (显示模型见 turn-run.ts)
export const TURN_STEP_KINDS = ["read", "search", "browse", "run", "edit", "image", "agent", "ask", "plan", "other"] as const;
export type TurnStepKind = (typeof TURN_STEP_KINDS)[number];
// 每步细节至多这么多行, 每行这么多字 (长回合不触发拆卡)
export const TURN_DETAIL_LINES = 8;
export const TURN_DETAIL_CHARS = 160;
/** 步骤上的过程字段: id 是网关里这次调用的键 (原地把 running 改成 done), parent 是子任务所属那步的 id, end 是这步结束时间。 */
export type MsgCardStepRun = { id?: string; kind?: TurnStepKind; detail?: string[]; parent?: string; end?: number };

// 计划清单: src todo 是待办类工具的输入 (update_plan / TodoWrite), dispatch 是 Hark 子任务派生; 两样都没有就不画, 不编
export const MSG_CARD_PLAN_STATES = ["done", "now", "todo", "err"] as const;
export type MsgCardPlanState = (typeof MSG_CARD_PLAN_STATES)[number];
export const MSG_CARD_PLAN_SRCS = ["todo", "dispatch"] as const;
export type MsgCardPlanItem = { text: string; state: MsgCardPlanState; added?: boolean };
export type MsgCardPlan = { items: MsgCardPlanItem[]; src: (typeof MSG_CARD_PLAN_SRCS)[number] };
export const MAX_PLAN_ITEMS = 30;
// 等批准的请求 (主人定 v1: 两端只画 "需要你在 Hark 里批准" + 看对话, 没有就地回答的接口): title 要批的事, who 谁能批, id 网关里这条请求的键
export type MsgCardAsk = { title: string; who?: string; id?: string; why?: string; at?: number };

/** 过程类实时更新: steps 按 id 增改 (没 id 或没见过的接在后面), plan 整份换 (null 清掉), ask 换 (null 清掉); 只改进行中的最后一张卡。 */
export type TurnRunStep = { op: "steps"; steps: MsgCardStep[] } | { op: "plan"; plan: MsgCardPlan | null } | { op: "ask"; ask: MsgCardAsk | null };
export const TURN_RUN_OPS: readonly TurnRunStep["op"][] = ["steps", "plan", "ask"];
export const isTurnRunStep = (s: { op: string }): s is TurnRunStep => (TURN_RUN_OPS as readonly string[]).includes(s.op);
/** 并进动态那一步的过程 (#2444 续): 盯梢每轮把进行中那条的步骤, 计划, 等批准随 live 一起写, 一轮只改一次卡; 没给的键不动, null 清掉。 */
export type TurnLiveRun = { steps?: MsgCardStep[]; plan?: MsgCardPlan | null; ask?: MsgCardAsk | null };
/** 动态里带的过程拆成过程更新 (turnApply 逐条走, 同单发)。 */
export const liveRunSteps = (r: TurnLiveRun): TurnRunStep[] => [...(r.steps?.length ? [{ op: "steps" as const, steps: r.steps }] : []), ...(r.plan !== undefined ? [{ op: "plan" as const, plan: r.plan }] : []), ...(r.ask !== undefined ? [{ op: "ask" as const, ask: r.ask }] : [])];
/** 卡上的过程字段 (turnApply 原样带到下一版)。 */
export type MsgCardRun = { plan?: MsgCardPlan; ask?: MsgCardAsk };

const obj = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const line = (v: unknown, max = TURN_DETAIL_CHARS): string | undefined => (typeof v === "string" && v.trim() ? v.replace(/\s+/g, " ").trim().slice(0, max) : undefined);
const among = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === "string" && (list as readonly string[]).includes(v);
const stamp = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined);

/** 细节行: 字符串按换行拆, 数组逐项; 至多 TURN_DETAIL_LINES 行 × TURN_DETAIL_CHARS 字。 */
export function detailLines(v: unknown): string[] {
  const raw = typeof v === "string" ? v.split("\n") : Array.isArray(v) ? v : [];
  return raw.flatMap((x) => line(x) ?? []).slice(0, TURN_DETAIL_LINES);
}

/** 读步骤上的过程字段 (parseMsgCard 用)。 */
export function stepRunOf(s: Record<string, unknown>): MsgCardStepRun {
  const id = line(s.id), parent = line(s.parent), end = stamp(s.end), detail = detailLines(s.detail);
  return { ...(id ? { id } : {}), ...(among(TURN_STEP_KINDS, s.kind) ? { kind: s.kind } : {}), ...(detail.length ? { detail } : {}), ...(parent ? { parent } : {}), ...(end ? { end } : {}) };
}

/** 读计划清单: 没有一项合法的返回 undefined。 */
export function parsePlan(v: unknown): MsgCardPlan | undefined {
  const p = obj(v);
  if (!p || !Array.isArray(p.items)) return undefined;
  const items = p.items.slice(0, MAX_PLAN_ITEMS).flatMap((x): MsgCardPlanItem[] => {
    const o = obj(x), text = line(o?.text);
    return o && text ? [{ text, state: among(MSG_CARD_PLAN_STATES, o.state) ? o.state : "todo", ...(o.added === true ? { added: true } : {}) }] : [];
  });
  return items.length ? { items, src: among(MSG_CARD_PLAN_SRCS, p.src) ? p.src : "todo" } : undefined;
}

/** 读等批准请求: 要有 title。 */
export function parseAsk(v: unknown): MsgCardAsk | undefined {
  const a = obj(v), title = line(a?.title);
  if (!a || !title) return undefined;
  const who = line(a.who), id = line(a.id), why = line(a.why), at = stamp(a.at);
  return { title, ...(who ? { who } : {}), ...(id ? { id } : {}), ...(why ? { why } : {}), ...(at ? { at } : {}) };
}

/** 卡上过程字段的校验版 (parseMsgCard 展开进卡)。 */
export function cardRunOf(c: Record<string, unknown>): MsgCardRun {
  const plan = parsePlan(c.plan), ask = parseAsk(c.ask);
  return { ...(plan ? { plan } : {}), ...(ask ? { ask } : {}) };
}

const sameStep = (a: MsgCardStep, b: MsgCardStep): boolean => JSON.stringify({ ...a, at: 0, upd: 0 }) === JSON.stringify({ ...b, at: 0, upd: 0 });

/**
 * 按 id 原地增改步骤 (改 parts 里的 steps 数组, 调用方已复制): 卡上已有同 id 的步骤换成新版 (保留 at, 变了记 upd 与本组 upd); 返回没对上的 (调用方接在后面)。
 * append 带 id 的步骤也走它, 所以进行中按 steps 推过的步骤, 回复写完后整段追加时不重复。
 */
export function runStepsMerge(parts: MsgCardPart[], steps: MsgCardStep[], now: number): MsgCardStep[] {
  const rest: MsgCardStep[] = [];
  for (const s of steps) {
    let hit = false;
    for (const p of parts) {
      if (p.type !== "steps" || !s.id) continue;
      const i = p.steps.findIndex((x) => x.id === s.id);
      if (i < 0) continue;
      hit = true;
      const old = p.steps[i]!;
      if (sameStep(old, s)) break;
      p.steps[i] = { ...old, ...s, ...(old.at ? { at: old.at } : {}), upd: now, ...(s.status !== "running" && old.status === "running" && !s.end ? { end: now } : {}) };
      p.upd = now;
      break;
    }
    if (!hit) rest.push(s);
  }
  return rest;
}

/** plan / ask 两种更新: 改 run (卡上的过程字段); 返回有没有变。 */
export function runFieldsApply(run: MsgCardRun, step: Exclude<TurnRunStep, { op: "steps" }>): boolean {
  const key = step.op;
  const next = step.op === "plan" ? (step.plan ? parsePlan(step.plan) : undefined) : step.ask ? parseAsk(step.ask) : undefined;
  if (JSON.stringify(next) === JSON.stringify(run[key])) return false;
  if (next) Object.assign(run, { [key]: next });
  else delete run[key];
  return true;
}

/** 落定收尾: 还在 running 的步骤收成 done (出错时收成 error) 并记 end, 计划里正在做的那项出错时打叉, 等批准请求清掉。 */
export function runSettle(parts: MsgCardPart[], run: MsgCardRun, state: MsgCardState, now: number): void {
  const to = state === "error" ? "error" : "done";
  for (const p of parts) if (p.type === "steps" && p.steps.some((s) => s.status === "running")) p.steps = p.steps.map((s) => (s.status === "running" ? { ...s, status: to, end: s.end ?? now } : s));
  if (state === "error" && run.plan) run.plan = { ...run.plan, items: run.plan.items.map((x) => (x.state === "now" ? { ...x, state: "err" } : x)) };
  delete run.ask;
}
