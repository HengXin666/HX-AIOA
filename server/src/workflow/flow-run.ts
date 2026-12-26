import { FLOW_CHANGES, FLOW_KINDS, FLOW_OTHER, FLOW_OUTPUT_MAX, FLOW_PASS, FLOW_SOURCE_TYPE, FLOW_STEPS_MAX, FLOW_THEN, ctxMention, flowNext, flowRunOpen, flowSpec, flowTriggerNode, renderFlowText, type Envelope, type Flow, type FlowConfirm, type FlowConfirmState, type FlowNode, type FlowRun, type FlowRunState, type FlowStep, type FlowTriggerInfo } from "@hx-aioa/protocol";
import { isBotSource, senderUid } from "../bots";
import type { Core } from "../core";
import { grantMode, type GrantPoints } from "../ctx/grant-points";
import { aop } from "../aop/run";
import { botName } from "../ctx/mention";
import { TURN_KEY, turnOutput } from "../ctx/supplement";
import { eventText } from "../event-text";
import { CtxReader } from "../ctx/view";
import { groupOf } from "../store";
import { ERR_FLOW_AGENT_GONE, ERR_FLOW_BUSY, ERR_FLOW_EMPTY, ERR_FLOW_NO_AGENT, ERR_FLOW_STORE, FLOW_NOTE_STEPS, FLOW_NOTE_TURN, FLOW_RUN_START, FLOW_STEP_DISPATCH, FLOW_STEP_DONE, flowFailText, flowNoteLoops, flowNoteOther } from "./constants";
import { confirmCard, judgeExitOf, matchTrigger, postAs, postStep } from "./flow-points";

type In<P extends keyof GrantPoints> = GrantPoints[P]["in"];
// 一次推进停在哪: 等 Agent 回合 (wait 是 @ 那条的 seq), 停在确认, 或落定
type Halt = { run: FlowRun; wait: number };

const runId = () => `fr_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
const titleOf = (n: FlowNode) => n.title || FLOW_KINDS[n.type].title;
const who = (core: Core, uid: string) => {
  const u = core.users.get(uid);
  return u ? u.display || u.name : uid;
};

/** 等我确认那张卡的内容: 提示文字按进确认前的输入与触发渲染; by 是点了的人。 */
function confirmOf(core: Core, flow: Flow, r: FlowRun, step: Pick<FlowStep, "node" | "output">, state: FlowConfirmState, by?: string): FlowConfirm {
  const n = flow.graph.nodes.find((x) => x.id === step.node);
  const s = n ? flowSpec(n) : null;
  const text = s?.kind === "confirm" ? renderFlowText(s.text, { input: step.output ?? "", trigger: r.trigger.text }) : "";
  return { state, owner: flow.owner, ownerName: who(core, flow.owner), text, ...(by ? { by, byName: who(core, by) } : {}) };
}

/** 写下这次推进停在哪; 停在 Agent 步骤时再把那条 @ 交给桥接转发 (先记等待再转, 回合落定一定认领得到)。 */
async function persist(core: Core, h: Halt): Promise<void> {
  await core.flows?.put(h.run, h.wait);
  const ev = h.wait ? await core.store.bySeq(h.wait) : null;
  if (ev) core.ctx.onSaved(ev, true);
}

/** 起跑前检查: 触发后面连了节点, 每个 Agent 节点选了本群看得到的桥接云 Agent; 有问题回原因。 */
export async function flowProblem(core: Core, flow: Flow): Promise<string | null> {
  const t = flowTriggerNode(flow.graph);
  if (!t || !flowNext(flow.graph, t.id, FLOW_THEN)) return ERR_FLOW_EMPTY;
  for (const n of flow.graph.nodes) {
    const s = flowSpec(n);
    if (s.kind !== "agent") continue;
    if (!s.agent) return ERR_FLOW_NO_AGENT;
    const g = core.ctx.store.grant(s.agent);
    if (!g || g.expires <= Date.now() || !g.joined || !new CtxReader(core, g).sees(flow.channel) || (await grantMode(core, g)).mode !== "bridge") return ERR_FLOW_AGENT_GONE;
  }
  return null;
}

/** 落定: 写最后一次, 出错的在群里说明。 */
async function finish(core: Core, flow: Flow, r: FlowRun, state: FlowRunState, note?: string): Promise<Halt> {
  const done: FlowRun = { ...r, state, end: Date.now(), ...(note ? { note } : {}) };
  if (note && state === "failed") await postAs(core, flow, flowFailText(note), { mark: { run: r.id, node: "" } }).catch((e: unknown) => console.warn("工作流停下的说明没发出:", e));
  return { run: done, wait: 0 };
}

const stepOf = (n: FlowNode, more: Partial<FlowStep>): FlowStep => ({ node: n.id, kind: FLOW_KINDS[n.type].kind, title: titleOf(n), state: "running", at: Date.now(), ...more });

/** 从 from 节点的 exit 出口往下走, 直到派出一个 Agent 步骤, 停在确认或走完; 不写库, 由调用方按 Halt 写一次。 */
async function advance(core: Core, flow: Flow, start: FlowRun, from: string, exit: string, input: string): Promise<Halt> {
  let r = start;
  let at = from;
  let pin = exit;
  let cur = input;
  for (;;) {
    if (r.steps.length >= FLOW_STEPS_MAX) return finish(core, flow, r, "failed", FLOW_NOTE_STEPS);
    const n = flowNext(flow.graph, at, pin);
    if (!n) return finish(core, flow, r, "done");
    const s = flowSpec(n);
    const add = (step: FlowStep) => (r = { ...r, steps: [...r.steps, step] });
    switch (s.kind) {
      case "agent": {
        const text = renderFlowText(s.prompt, { input: cur, trigger: r.trigger.text });
        const out = await dispatchStep(core, { run: r, flow, node: n.id, agent: s.agent, text, session: s.session });
        if (!out.seq) {
          add(stepOf(n, { agent: s.agent, state: "failed", end: Date.now(), note: out.error ?? ERR_FLOW_AGENT_GONE }));
          return finish(core, flow, r, "failed", `「${titleOf(n)}」: ${out.error ?? ERR_FLOW_AGENT_GONE}`);
        }
        add(stepOf(n, { agent: s.agent, seq: out.seq }));
        return { run: r, wait: out.seq };
      }
      case "post": {
        const ev = await postStep(core, { run: r, flow, node: n.id, text: renderFlowText(s.text, { input: cur, trigger: r.trigger.text }) });
        add(stepOf(n, { state: "done", end: Date.now(), exit: FLOW_THEN, output: cur, ...(ev.seq ? { seq: ev.seq } : {}) }));
        pin = FLOW_THEN;
        break;
      }
      case "judge": {
        const got = (await judgeExitOf(core, { run: r, node: n.id, spec: s, input: cur })).exit;
        const e = got === FLOW_PASS || got === FLOW_CHANGES ? got : FLOW_OTHER;
        const loops = e === FLOW_CHANGES ? (r.loops[n.id] ?? 0) + 1 : (r.loops[n.id] ?? 0);
        r = { ...r, loops: { ...r.loops, [n.id]: loops } };
        if (e === FLOW_CHANGES && loops > s.maxLoops) {
          add(stepOf(n, { state: "failed", end: Date.now(), exit: e, output: cur }));
          return finish(core, flow, r, "failed", flowNoteLoops(titleOf(n), s.changes, s.maxLoops));
        }
        if (e === FLOW_OTHER && !flowNext(flow.graph, n.id, FLOW_OTHER)) {
          add(stepOf(n, { state: "failed", end: Date.now(), exit: e, output: cur }));
          return finish(core, flow, r, "failed", flowNoteOther(titleOf(n), s.pass, s.changes));
        }
        add(stepOf(n, { state: "done", end: Date.now(), exit: e, output: cur }));
        pin = e;
        break;
      }
      case "confirm": {
        const card = await confirmCard(core, { run: r, flow, node: n.id, confirm: confirmOf(core, flow, r, { node: n.id, output: cur }, "waiting") });
        add(stepOf(n, { state: "waiting", output: cur, ...(card.seq ? { seq: card.seq } : {}) }));
        return { run: { ...r, state: "waiting" }, wait: 0 };
      }
      case "trigger":
        return finish(core, flow, r, "done");
    }
    at = n.id;
  }
}

/** 切点 workflow.run.start: core 同一工作流同时只跑一次, 记运行, 从触发往下推进到第一个要等的地方。 */
export const startFlow = (core: Core, x: In<typeof FLOW_RUN_START>) =>
  aop.run(core, FLOW_RUN_START, x, async ({ flow, trigger, now }) => {
    const store = core.flows;
    if (!store) return { error: ERR_FLOW_STORE };
    if (await store.openRun(flow.id)) return { error: ERR_FLOW_BUSY };
    const t = flowTriggerNode(flow.graph);
    if (!t) return { error: ERR_FLOW_EMPTY };
    const r: FlowRun = { id: runId(), flow: flow.id, name: flow.name, channel: flow.channel, trigger, state: "running", steps: [], loops: {}, at: now };
    if (!(await store.insert(r))) return { error: ERR_FLOW_BUSY };
    const h = await advance(core, flow, r, t.id, FLOW_THEN, trigger.text).catch((e: unknown) => finish(core, flow, r, "failed", e instanceof Error ? e.message : String(e)));
    await persist(core, h);
    return { run: h.run };
  });

/** 切点 workflow.step.dispatch: core 以 "工作流 <名字>" 的身份在群里 @ 那个桥接云 Agent 带上提示词, 之后走现有桥接转发与回合卡; 回 @ 那条的 seq。 */
export const dispatchStep = (core: Core, x: In<typeof FLOW_STEP_DISPATCH>) =>
  aop.run(core, FLOW_STEP_DISPATCH, x, async ({ run: r, flow, node, agent, text, session }) => {
    const g = agent ? core.ctx.store.grant(agent) : null;
    if (!g) return { error: agent ? ERR_FLOW_AGENT_GONE : ERR_FLOW_NO_AGENT };
    if (g.expires <= Date.now() || !new CtxReader(core, g).sees(flow.channel) || (await grantMode(core, g)).mode !== "bridge") return { error: ERR_FLOW_AGENT_GONE };
    const ev = await postAs(core, flow, `@${await botName(core, g, flow.channel)} ${text}`, { mentions: [ctxMention(g.id)], mark: { run: r.id, node, ...(session === "fresh" ? { fresh: true } : {}) } });
    return ev ? { seq: ev.seq } : { error: ERR_FLOW_AGENT_GONE };
  });

/** 切点 workflow.step.done: core 回合正常落定且有回复才算做完, 输出是最后一条回复 (截到上限)。 */
export const doneStep = (core: Core, x: In<typeof FLOW_STEP_DONE>) => aop.run(core, FLOW_STEP_DONE, x, async ({ state, text }) => ({ ok: state === "done" && !!text.trim(), output: text.slice(0, FLOW_OUTPUT_MAX) }));

/** 桥接回合落定 (CtxService 定稿, 出错, 转发失败) 时调: 群里第 seq 条是哪次运行在等的 Agent 步骤, 认领后推进; 重复的落定认领不到, 什么也不做; 出错不往外抛。 */
export async function flowSettled(core: Core, b: { gid: string; seq: number; room: string }, state: "done" | "error"): Promise<void> {
  await settleTurn(core, { seq: b.seq, state, text: async () => (state === "done" ? turnOutput(core, b, TURN_KEY) : "") }).catch((e: unknown) => console.warn("工作流推进出错:", e));
}

async function settleTurn(core: Core, x: { seq: number; state: "done" | "error"; text: () => Promise<string> }): Promise<void> {
  const store = core.flows;
  const r = await store?.waiting(x.seq);
  if (!store || !r || r.state !== "running") return;
  const i = r.steps.findIndex((s) => s.seq === x.seq && s.state === "running");
  const step = r.steps[i];
  if (!step) return;
  const out = await doneStep(core, { run: r, node: step.node, state: x.state, text: await x.text() });
  const steps = r.steps.slice();
  steps[i] = { ...step, state: out.ok ? "done" : "failed", end: Date.now(), exit: FLOW_THEN, output: out.output, ...(out.ok ? {} : { note: FLOW_NOTE_TURN }) };
  const next: FlowRun = { ...r, steps };
  if (!(await store.put(next, 0, { state: "running", wait: x.seq }))) return;
  const flow = await store.flow(r.flow);
  const h = !flow ? { run: { ...next, state: "failed" as const, end: Date.now(), note: FLOW_NOTE_TURN }, wait: 0 } : out.ok ? await advance(core, flow, next, step.node, FLOW_THEN, out.output).catch((e: unknown) => finish(core, flow, next, "failed", e instanceof Error ? e.message : String(e))) : await finish(core, flow, next, "failed", `「${step.title}」: ${FLOW_NOTE_TURN}`);
  await persist(core, h);
}

/** 停在确认的运行: 卡换成 "已继续", 从确认节点往下走 (把进确认前的输入传下去); by 是点继续的人。 */
export async function continueFlow(core: Core, r: FlowRun, flow: Flow, by: string): Promise<FlowRun> {
  const store = core.flows!;
  const i = r.steps.findIndex((s) => s.state === "waiting");
  const step = r.steps[i]!;
  const steps = r.steps.slice();
  steps[i] = { ...step, state: "done", end: Date.now(), exit: FLOW_THEN };
  const next: FlowRun = { ...r, state: "running", steps };
  if (!(await store.put(next, 0, { state: "waiting", wait: 0 }))) return (await store.run(r.id)) ?? r;
  await confirmCard(core, { run: next, flow, node: step.node, confirm: confirmOf(core, flow, r, step, "continued", by) }).catch((e: unknown) => console.warn("确认卡没换成已继续:", e));
  const h = await advance(core, flow, next, step.node, FLOW_THEN, step.output ?? "").catch((e: unknown) => finish(core, flow, next, "failed", e instanceof Error ? e.message : String(e)));
  await persist(core, h);
  return h.run;
}

/** 停止: 开着的运行落定为 stopped, 在跑的那步标失败, 停在确认时卡换成 "已停止"; 之后它的回合落定认领不到。 */
export async function stopFlow(core: Core, r: FlowRun, flow: Flow, by: string, note: string): Promise<FlowRun | null> {
  if (!flowRunOpen(r)) return null;
  const done: FlowRun = { ...r, state: "stopped", end: Date.now(), note, steps: r.steps.map((s) => (s.state === "running" || s.state === "waiting" ? { ...s, state: "failed", end: Date.now() } : s)) };
  const wait = r.steps.find((s) => s.state === "running")?.seq ?? 0;
  if (!(await core.flows?.put(done, 0, { state: r.state, wait }))) return null;
  const asking = r.state === "waiting" ? r.steps.find((s) => s.state === "waiting" && s.kind === "confirm") : undefined;
  if (asking) await confirmCard(core, { run: done, flow, node: asking.node, confirm: confirmOf(core, flow, r, asking, "stopped", by) }).catch((e: unknown) => console.warn("确认卡没换成已停止:", e));
  return done;
}

/** 落库后: 人说的话 (不是机器人, 不是工作流自己发的) 含本群某个开着的工作流的关键词, 就以关键词触发它。 */
export async function flowKeyword(core: Core, ev: Envelope): Promise<void> {
  const channel = groupOf(ev);
  if (!core.flows || !channel || ev.deleted || ev.kind !== "event" || isBotSource(ev.source) || ev.source.type === FLOW_SOURCE_TYPE) return;
  const flows = await core.flows.keywordFlows(channel);
  if (!flows.length) return;
  const said = eventText(ev);
  for (const flow of flows) {
    const by = senderUid(core, ev) ?? "";
    if (!(await matchTrigger(core, { flow, channel, seq: ev.seq, by, text: said })).hit) continue;
    const trigger: FlowTriggerInfo = { mode: "keyword", text: said, by, seq: ev.seq };
    await startFlow(core, { flow, trigger, now: Date.now() }).catch((e: unknown) => console.warn("关键词触发工作流出错:", e));
  }
}

