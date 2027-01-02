import { bindingLedger, topicAnchor, topicConclusion, topicOrder, type Binding, type CtxIdleWait, type Envelope, type LedgerJudged, type Topic, type TopicAcceptance, type TopicState, type TopicVerdict, type TopicWriter, type VcsOpen } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { type GrantPoints } from "../ctx/grant-points";
import { aop } from "../aop/run";

// 议题的切点 (#830): 业务代码只经这里调, core: 是最里层的默认实现, 插件在 aspects 里按同名切点包在外面
type In<P extends keyof GrantPoints> = GrantPoints[P]["in"];
// 议题结单之后 (#2149): core: 空, 插件在 next 之后跟着改自己的状态, 改了的待办标题并进 todos
export type TopicPoints = {
  "topic.settled": { in: { topic: Topic; status: "done" | "dropped"; by: string; now: number }; out: { todos: string[] } };
  // 落实总账 (#2259): 看的人读得到的原话绑定怎么计数, 哪几句算假完成
  "topic.ledger.judge": { in: { viewer: string; bindings: Binding[]; open: VcsOpen }; out: LedgerJudged };
  // 主人验收之后 (#2622): 打回怎么回给执行者; core 在群里原话下以主人身份回一条 (ledger-write.ts rejectReply)
  "topic.ledger.review": { in: { binding: Binding; by: string }; out: { posted: boolean } };
  // 这些 issue / PR 号里哪些在代码托管还开着; core 不知道 (known: false)
  "vcs.items.open": { in: { uid: string; issues: number[]; prs: number[] }; out: VcsOpen };
  // 议题卡结构化字段 (#2423): 状态闸, 验收结果, 真进展, 租约 (影子), 等主人判定; core 都在协议 topic-fields.ts
  "topic.state.transition": { in: { topic: Topic; from?: TopicState; to: TopicState; by: string; writer: TopicWriter; acceptance: TopicAcceptance[] }; out: TopicVerdict };
  "topic.acceptance.judge": { in: { topic: Topic; item: TopicAcceptance; before?: TopicAcceptance; by: string; writer: TopicWriter }; out: TopicVerdict };
  "topic.progress.mark": { in: { before: Topic; after: Topic; by: string }; out: { progress: boolean } };
  "topic.owner.lease": { in: { topic: Topic; now: number }; out: { expired: boolean; over: number; to?: string; apply: boolean } };
  "topic.wait.of": { in: { topic: Topic }; out: { wait: CtxIdleWait | null } };
};

/** 议题里 before 之前最近 limit 条: 发进议题的 (ev.topic) 与开议题时从群流收进来的, 按 seq 升序。 */
export async function topicMessages(core: Core, t: Topic, before: number, limit: number): Promise<Envelope[]> {
  return (await topicRows(core, t, before, limit)).evs;
}

/** 同 topicMessages, 另说取到的行里有没有撤回的: 撤回的占了取数名额, 读副本按页补时条数对不上 Hub, 这时不给页模型 (#1849)。 */
export async function topicRows(core: Core, t: Topic, before: number, limit: number): Promise<{ evs: Envelope[]; tomb: boolean }> {
  const own = await core.store.topicBefore(t.id, before, limit);
  const got = await core.store.bySeqs(t.collected.filter((s) => s < before).slice(-limit));
  const all = [...got, ...own];
  return { evs: all.filter((e) => !e.deleted).sort((a, b) => a.seq - b.seq).slice(-limit), tomb: all.some((e) => e.deleted) };
}

/** 切点 agent.context.compose: core: 触发在议题里给议题内最近 count 条, 在群流里给群流前 count 条 (议题里的消息不算群流)。 */
export const composeContext = (core: Core, x: In<"agent.context.compose">) =>
  aop.run(core, "agent.context.compose", x, async (y) => ({
    context: y.topic ? await topicMessages(core, y.topic, y.seq, y.count) : await core.store.groupBefore(y.room, y.seq, y.count, true),
    ...(y.topic ? { topic: y.topic } : {}),
    ...(y.repo ? { repo: y.repo } : {}),
  }));

/** 切点 topic.anchor.collect: core: 协议 topicAnchor (起点 anchor, 其次引用的那条, 都没有取最近 5 分钟分隔之后的第一条; 默认全收)。 */
export const collectAnchor = (core: Core, x: In<"topic.anchor.collect">) => aop.run(core, "topic.anchor.collect", x, async (y) => topicAnchor(y.msgs, y));

/** 切点 topic.conclusion.card: core: 协议 topicConclusion。 */
export const conclusionCard = (core: Core, x: In<"topic.conclusion.card">) => aop.run(core, "topic.conclusion.card", x, async (y) => topicConclusion(y.topic, y.conclusion));

/** 切点 topic.list.order: core: 协议 topicOrder (进行中在前, 按最近动静从新到旧, 默认不含已结)。 */
export const orderTopics = (core: Core, x: In<"topic.list.order">) => aop.run(core, "topic.list.order", x, async (y) => ({ topics: topicOrder(y.topics, y.all) }));

/** 切点 topic.settled: core: 什么也不做; 插件 (待办) 的失败只记日志, 不影响结单。 */
export const topicSettled = (core: Core, x: In<"topic.settled">) =>
  aop.run(core, "topic.settled", x, async () => ({ todos: [] as string[] })).catch((e: unknown) => (console.warn("议题结单切点失败:", e), { todos: [] as string[] }));

/** 切点 vcs.items.open: core: 不知道 (没接代码托管时不判假完成), 代码托管插件在外面给开着的号。 */
export const itemsOpen = (core: Core, x: In<"vcs.items.open">) => aop.run(core, "vcs.items.open", x, async (): Promise<VcsOpen> => ({ known: false, issues: [], prs: [] }));

/** 切点 topic.ledger.judge: core: 协议 bindingLedger。 */
export const ledgerJudge = (core: Core, x: In<"topic.ledger.judge">) => aop.run(core, "topic.ledger.judge", x, async (y) => bindingLedger(y));
