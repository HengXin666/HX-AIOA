import { ADVANCE_SOURCE, BUDGET_OVER_LABEL, budgetCheckCore, type BudgetOver, type CtxBudgetVerdict, type CtxGrant, type TaskBudget, type TaskSpent } from "@hx-aioa/protocol";
import { messageInput } from "../api-events";
import { aop } from "../aop/run";
import type { Core } from "../core";
import { hintRoute } from "../rules/engine";

// 单任务预算 (#2424 i3, 切点 ctx.budget.check): 只记写了预算的议题 (卡字段 budget, #2423), 一条 DO KV; 超了记 over, 之后急停门对这个议题的派活与转发都拒
const KEY = "advance_budget";
type Book = Record<string, TaskSpent>;
// 议题卡的预算字段 (#2423 定名): until 是截止时刻, 换成墙钟时长按第一次记花费算
type TopicBudgetField = { turns?: number; tokens?: number; until?: number };
const books = new WeakMap<Core, Book>();
const ROUTE = hintRoute("loud", ADVANCE_SOURCE.name);

async function bookOf(core: Core): Promise<Book> {
  const hit = books.get(core);
  if (hit) return hit;
  // 没有设置存储的核心 (只读工具, 单测替身) 按空账本, 不记
  const b = (core.config?.storage ? await core.config.storage.get<Book>(KEY) : undefined) ?? {};
  books.set(core, b);
  return b;
}

/** 议题写了的预算; 没写给 undefined (不记不判)。 */
export function topicBudget(core: Core, topic: number | undefined, since?: number): TaskBudget | undefined {
  const raw = topic ? (core.chats.topics.get(topic) as { budget?: TopicBudgetField } | undefined)?.budget : undefined;
  if (!raw || (raw.turns === undefined && raw.tokens === undefined && raw.until === undefined)) return undefined;
  return { ...(raw.turns !== undefined ? { turns: raw.turns } : {}), ...(raw.tokens !== undefined ? { tokens: raw.tokens } : {}), ...(raw.until !== undefined && since !== undefined ? { wallMs: raw.until - since } : {}) };
}

/** 这个议题已熔断的那一项; 没熔断给 undefined。 */
export async function budgetOver(core: Core, topic: number | undefined): Promise<BudgetOver | undefined> {
  return topic ? (await bookOf(core))[String(topic)]?.over : undefined;
}

/** 已花费 (单测与对账读)。 */
export async function budgetSpent(core: Core, topic: number): Promise<TaskSpent | undefined> {
  return (await bookOf(core))[String(topic)];
}

/** 记一笔花费 (回合落定时 turns 加 1, 有读数时带 tokens) 并过 ctx.budget.check; 第一次超限记 over 并返回它。没写预算的议题不记。 */
export async function budgetSpend(core: Core, uid: string, topic: number | undefined, add: { turns?: number; tokens?: number }, now = Date.now()): Promise<BudgetOver | undefined> {
  if (!topic || !topicBudget(core, topic)) return undefined;
  const book = await bookOf(core);
  const k = String(topic);
  const was = book[k] ?? { turns: 0, tokens: 0, since: now };
  if (was.over) return undefined;
  const spent: TaskSpent = { ...was, turns: was.turns + (add.turns ?? 0), tokens: was.tokens + (add.tokens ?? 0) };
  const budget = topicBudget(core, topic, spent.since);
  const v: CtxBudgetVerdict = await aop.run(core, "ctx.budget.check", { uid, topic, budget: budget ?? {}, spent, now }, async (x) => budgetCheckCore(x.budget, x.spent, x.now));
  book[k] = v.ok ? spent : { ...spent, over: v.over };
  await core.config?.storage?.put(KEY, book);
  return v.ok ? undefined : v.over;
}

/** 熔断说明 (进群, 给主人看)。 */
export const budgetOverText = (topic: number, over: BudgetOver, s?: TaskSpent): string => `议题 #${topic} 预算用完 (${BUDGET_OVER_LABEL[over]}${s ? `, 已用 ${s.turns} 回合` : ""}), 已转 failed:budget, 不再派活与转发, 需要主人定夺`;

/** 回合落定时调 (receipt.ts turnSettled): 议题范围的桥接记一回合; 刚熔断就在群里说一条 (响铃, 进主人的需要我)。 */
export async function budgetTurn(core: Core, g: Pick<CtxGrant, "uid" | "scope">, now = Date.now()): Promise<void> {
  const topic = g.scope.kind === "room" ? g.scope.topic : undefined;
  const over = await budgetSpend(core, g.uid, topic, { turns: 1 }, now);
  if (!over || !topic || g.scope.kind !== "room") return;
  const input = messageInput({ text: budgetOverText(topic, over, await budgetSpent(core, topic)) });
  if (typeof input !== "string") await core.pipeline.fromInput({ ...input, channel: g.scope.channel }, { source: { ...ADVANCE_SOURCE }, sourceInfo: null }, ROUTE);
}
