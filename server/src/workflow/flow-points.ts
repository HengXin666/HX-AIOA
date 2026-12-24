import { FLOW_SOURCE_TYPE, flowConfirmKey, flowKeywordHit, flowPalette, flowSourceId, flowSourceName, flowSpec, flowTriggerNode, judgeExit, type Envelope, type Flow, type FlowMark } from "@hx-aioa/protocol";
import { messageInput } from "../api-events";
import type { Core } from "../core";
import { type GrantPoints } from "../ctx/grant-points";
import { aop } from "../aop/run";
import { ERR_FLOW_OWNER, flowConfirmText } from "./constants";

// 用户工作流 (#819) 的行为切点: 业务代码只经这里调, core: 是最里层的默认实现, 插件在 aspects 里按同名切点包在外面 (契约在协议 AOP_POINTS)
type In<P extends keyof GrantPoints> = GrantPoints[P]["in"];

/** 以 "工作流 <名字>" 的身份往群里发一条; mark 记着是哪次运行哪一步; 给 dedupeKey 时同一张卡换内容同 id 重发。 */
export async function postAs(core: Core, flow: Flow, text: string, more: { mentions?: string[]; mark: FlowMark; dedupeKey?: string }): Promise<Envelope | null> {
  const input = messageInput({ text });
  if (typeof input === "string") return null;
  Object.assign(input.data as object, { flow: more.mark });
  return core.pipeline.fromInput({ ...input, channel: flow.channel, ...(more.mentions ? { mentions: more.mentions } : {}), ...(more.dedupeKey ? { dedupeKey: more.dedupeKey } : {}) }, { source: { id: flowSourceId(flow.id), name: flowSourceName(flow.name), type: FLOW_SOURCE_TYPE }, sourceInfo: null, by: flow.owner } as never);
}

/** 切点 workflow.trigger.match: core: 触发是关键词模式且消息正文含关键词。 */
export const matchTrigger = (core: Core, x: In<"workflow.trigger.match">) =>
  aop.run(core, "workflow.trigger.match", x, async (y) => {
    const t = flowTriggerNode(y.flow.graph);
    return { hit: !!t && flowKeywordHit(flowSpec(t), y.text) };
  });

/** 切点 workflow.judge.exit: core: 协议 judgeExit (两个词都出现取最后出现的, 都没有走 other)。 */
export const judgeExitOf = (core: Core, x: In<"workflow.judge.exit">) => aop.run(core, "workflow.judge.exit", x, async (y) => ({ exit: judgeExit(y.spec, y.input) }));

/** 切点 workflow.confirm.card: core: 以工作流身份发一张带 继续 / 停止 的卡 (data.flow.confirm), 状态变了按同一去重键重发换内容; 回卡那条的 seq。 */
export const confirmCard = (core: Core, x: In<"workflow.confirm.card">) =>
  aop.run(core, "workflow.confirm.card", x, async ({ run: r, flow, node, confirm }) => {
    const ev = await postAs(core, flow, flowConfirmText(confirm), { mark: { run: r.id, node, confirm }, dedupeKey: flowConfirmKey(r.id, node) });
    return ev ? { seq: ev.seq } : {};
  });

/** 切点 workflow.confirm.answer: core: 只有创建者能点 继续 / 停止。 */
export const answerConfirm = (core: Core, x: In<"workflow.confirm.answer">) => aop.run(core, "workflow.confirm.answer", x, async (y) => (y.by === y.flow.owner ? { allowed: true } : { allowed: false, reason: ERR_FLOW_OWNER }));

/** 切点 workflow.post.send: core: 以 "工作流 <名字>" 的身份把渲染好的文字发进群。 */
export const postStep = (core: Core, x: In<"workflow.post.send">) =>
  aop.run(core, "workflow.post.send", x, async ({ run: r, flow, node, text }) => {
    const ev = await postAs(core, flow, text, { mark: { run: r.id, node } });
    return ev ? { seq: ev.seq } : {};
  });

/** 切点 workflow.node.kinds: core: 协议 flowPalette (除触发外每种一项); 插件可删减, 改名, 换说明, 排序。 */
export const nodeKinds = (core: Core, x: Omit<In<"workflow.node.kinds">, "kinds">) => aop.run(core, "workflow.node.kinds", { ...x, kinds: flowPalette() }, async (y) => ({ kinds: y.kinds }));
