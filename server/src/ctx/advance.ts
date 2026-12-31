import { ADVANCE_SOURCE, BOARD_GROUP, SETTING_ADVANCE_MODE, TODO_PLUGIN, advanceModeOf, advanceSentText, ctxMention, localPickCore, rankDispatch, type CtxAdvanced, type CtxAdvanceMode, type CtxAdvancePlan, type CtxAdvanceReady, type CtxGatewayAgent, type CtxGrant, type CtxLocalAgent, type TaskItemState, type TodoItem } from "@hx-aioa/protocol";
import { messageInput } from "../api-events";
import { aop } from "../aop/run";
import type { Core } from "../core";
import { syncTodos } from "../plugins/api-todos";
import { todoSvc } from "../plugins/todo-svc";
import { hintRoute } from "../rules/engine";
import { budgetOver } from "./budget";
import { agentsCore, sendCore } from "./dispatch";
import { passGate } from "./dispatch-gate";
import { topicWaitOf } from "./idle-watch";
import { boardWritten } from "../converge/write";
import { localPool } from "./local-pool";

// 推进器 (#2424 i1): 半小时对账先跑一轮, 前置都 done 的看板行挑空闲有额度的 Agent 自动派 (切点 ctx.advance.plan / pick / send); 默认影子只记 "本来会派给谁"
// 只认带前置 (after) 的派活方看板行: 没前置的活还是派活的人自己点名; 生活类与周期待办 (没有 leadId) 不进
// 本地 Agent (#2492): 派活方颁发人名下的本地行也进候选 (localPickCore 过滤阻塞 / 离线), 不论开关都只在结果行记 local (本来会派给谁), 不真派
const ROUTE = hintRoute("room", ADVANCE_SOURCE.name);
const WAIT_STATES = ["wait_owner", "wait_external"];
// 前置只认验收路径写的 done (#2422 task.done.guard), 待验收 needs_verify 不算
const DONE: TaskItemState = "done";
const OPEN: TaskItemState = "open";

// 议题卡上推进器要读的字段 (#2423 定名): state 议题内状态, owner 负责人租约 (lease 到期时刻)
export type AdvanceTopic = { id: number; state?: string; owner?: { id: string; lease: number }; wait: boolean };
export type AdvanceFacts = { now: number; rows: readonly TodoItem[]; roomOf: (leadId: string) => string | undefined; topicOf: (id: number) => AdvanceTopic | undefined; over: ReadonlySet<number> };

/** 可派集合 (ctx.advance.plan 的判定): 待开工, 有前置且都 done, 派活方在群里, 议题没有有效负责人, 不在等主人, 预算没熔断。 */
export function advanceReady(f: AdvanceFacts): CtxAdvancePlan {
  const byId = new Map(f.rows.map((t) => [t.id, t]));
  const out: CtxAdvancePlan = { ready: [], held: [] };
  for (const t of f.rows) {
    if (!t.leadId || t.state !== OPEN || !t.after?.length) continue;
    const hold = (why: CtxAdvancePlan["held"][number]["why"]) => void out.held.push({ id: t.id, why });
    if (!t.after.every((a) => byId.get(a)?.state === DONE)) {
      hold("after");
      continue;
    }
    const room = f.roomOf(t.leadId);
    if (!room) {
      hold("room");
      continue;
    }
    const topic = t.topic ? f.topicOf(t.topic) : undefined;
    if (topic?.owner && topic.owner.lease > f.now) hold("lease");
    else if (topic?.wait) hold("wait");
    else if (t.topic && f.over.has(t.topic)) hold("budget");
    else out.ready.push({ id: t.id, title: t.title, leadId: t.leadId, room, ...(t.topic ? { topic: t.topic } : {}), after: t.after.map((a) => byId.get(a)?.title ?? a) });
  }
  return out;
}

/** ctx.advance.plan 的 core: 读看板与议题卡, 交给 advanceReady。 */
export const planCore =
  (core: Core) =>
  async ({ uid, now }: { uid: string; now: number }): Promise<CtxAdvancePlan> => {
    if (!core.kernel.isEnabled(uid, TODO_PLUGIN)) return { ready: [], held: [] };
    const rows = todoSvc(core).todos.list(BOARD_GROUP, uid);
    const topics = [...new Set(rows.flatMap((t) => (t.topic ? [t.topic] : [])))];
    const over = new Set<number>();
    for (const id of topics) if (await budgetOver(core, id)) over.add(id);
    const roomOf = (leadId: string) => {
      const g = core.ctx.store.grant(leadId);
      return g && g.expires > now && g.scope.kind === "room" ? g.scope.channel : undefined;
    };
    const topicOf = (id: number): AdvanceTopic | undefined => {
      const t = core.chats.topics.get(id) as ({ state?: string; owner?: { id: string; lease: number } } & object) | undefined;
      if (!t) return undefined;
      // 卡上有结构化 state (#2423) 就只认它, 没有时沿用对账的等主人判定
      const wait = t.state ? WAIT_STATES.includes(t.state) : topicWaitOf(core, id) !== null;
      return { id, ...(t.state ? { state: t.state } : {}), ...(t.owner ? { owner: t.owner } : {}), wait };
    };
    return advanceReady({ now, rows, roomOf, topicOf, over });
  };

/** 这一轮已选过的本地令牌在 taken 里的键。 */
export const localTaken = (id: string): string => `local:${id}`;

/** ctx.advance.pick 的 core: 复用派活选人的排序 (空闲有额度 > 未使用), 这一轮已派过的不再选; 排好的整串给 send 依次试; 本地行 (#2492) 按 localPickCore 排进 local (影子)。 */
export const pickCore = async ({ agents, taken, locals }: { uid: string; ready: CtxAdvanceReady; agents: CtxGatewayAgent[]; taken: string[]; locals?: CtxLocalAgent[] }): Promise<{ order: CtxGatewayAgent[]; local?: CtxLocalAgent[] }> => {
  const local = locals?.length ? localPickCore(locals).filter((l) => !taken.includes(localTaken(l.id))) : [];
  return { order: rankDispatch(agents).filter((a) => !taken.includes(`${a.gateway}/${a.agentId}`)), ...(local.length ? { local } : {}) };
};

const textOf = (r: CtxAdvanceReady, t: TodoItem | undefined): string => [`看板「${r.title}」的前置 ${r.after.map((a) => `「${a}」`).join(" ")} 已完成${r.topic ? ` (议题 #${r.topic})` : ""}`, ...(t?.note ? [t.note] : []), ...(t?.repo && t.issue ? [`${t.repo}#${t.issue}`] : []), ...(t?.link ? [t.link] : [])].join("\n");

/** ctx.advance.send 的 core: 过急停门, 按排好的顺序经 ctx.dispatch.send 发, 第一个成了就回写看板行 (who, doing) 并在群里说明; 影子只记第一个。 */
export const advSendCore =
  (core: Core) =>
  async ({ uid, ready: r, order, mode, lead }: { uid: string; ready: CtxAdvanceReady; order: CtxGatewayAgent[]; mode: CtxAdvanceMode; lead: CtxGrant }): Promise<CtxAdvanced> => {
    const base = { id: r.id, title: r.title, room: r.room, ...(r.topic ? { topic: r.topic } : {}) };
    if (!order.length) return { ...base, outcome: "no_agent" };
    if (mode === "shadow") return { ...base, to: order[0]!.name, outcome: "would" };
    const stop = await passGate(core, { uid, exit: "advance.send", by: ctxMention(lead.id), room: r.room, ...(r.topic ? { topic: r.topic } : {}), to: order[0]!.name });
    if (stop) return { ...base, outcome: "paused", err: stop };
    const svc = todoSvc(core);
    const all = svc.todos.list(BOARD_GROUP, uid);
    const row = all.find((t) => t.id === r.id);
    const errs: string[] = [];
    for (const a of order) {
      try {
        await aop.run(core, "ctx.dispatch.send", { grant: lead, req: { gateway: a.gateway, agentId: a.agentId, text: textOf(r, row), title: r.title } }, sendCore(core));
      } catch (e) {
        errs.push(`${a.name}: ${e instanceof Error ? e.message : String(e)}`);
        continue;
      }
      const w = svc.todos.upsert(BOARD_GROUP, [{ id: r.id, who: a.name, state: "doing" }], Date.now(), uid);
      if (typeof w !== "string" && w.rev) syncTodos(core, BOARD_GROUP, w.rev, uid);
      if (typeof w !== "string") boardWritten(core, ADVANCE_SOURCE.id, all, w.todos);
      await advNotice(core, r.room, advanceSentText(r.title, a.name, r.after)).catch((e: unknown) => console.warn("推进器说明没发出:", e));
      return { ...base, to: a.name, outcome: "sent" };
    }
    return { ...base, outcome: "failed", err: errs.join("; ") };
  };

async function advNotice(core: Core, room: string, text: string): Promise<void> {
  const input = messageInput({ text });
  if (typeof input === "string") return;
  await core.pipeline.fromInput({ ...input, channel: room }, { source: { ...ADVANCE_SOURCE }, sourceInfo: null }, ROUTE);
}

/** 对账前跑一轮推进: 每条可派的用它派活方的令牌列人员池, 选人, 派 (影子只记); 一条出错不挡别的。 */
export async function advanceRound(core: Core, uid: string, now: number): Promise<{ mode: CtxAdvanceMode; advanced: CtxAdvanced[] }> {
  const mode = advanceModeOf((await core.config.settings())[SETTING_ADVANCE_MODE]);
  const plan = await aop.run(core, "ctx.advance.plan", { uid, now }, planCore(core));
  const advanced: CtxAdvanced[] = [];
  const taken: string[] = [];
  const pools = new Map<string, CtxGatewayAgent[]>();
  const localsBy = new Map<string, CtxLocalAgent[]>();
  for (const r of plan.ready) {
    const lead = core.ctx.store.grant(r.leadId);
    if (!lead) continue;
    try {
      let agents = pools.get(lead.id);
      if (!agents) pools.set(lead.id, (agents = (await aop.run(core, "ctx.dispatch.agents", { grant: lead, quota: true }, agentsCore(core))).agents));
      let locals = localsBy.get(lead.uid);
      if (!locals) localsBy.set(lead.uid, (locals = await localPool(core, lead.uid, now).catch((e: unknown) => (console.warn("推进器读本地行失败:", e), []))));
      const { order, local } = await aop.run(core, "ctx.advance.pick", { uid, ready: r, agents, taken, ...(locals.length ? { locals } : {}) }, pickCore);
      const out = await aop.run(core, "ctx.advance.send", { uid, ready: r, order, mode, lead }, advSendCore(core));
      const hit = order.find((a) => a.name === out.to);
      if (hit && (out.outcome === "sent" || out.outcome === "would")) taken.push(`${hit.gateway}/${hit.agentId}`);
      const loc = local?.[0];
      if (loc) taken.push(localTaken(loc.id));
      advanced.push(loc ? { ...out, local: loc.name } : out);
    } catch (e) {
      advanced.push({ id: r.id, title: r.title, room: r.room, ...(r.topic ? { topic: r.topic } : {}), outcome: "failed", err: e instanceof Error ? e.message : String(e) });
    }
  }
  return { mode, advanced };
}
