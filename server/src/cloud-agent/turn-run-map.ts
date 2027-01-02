import { cloudAskOf, listId, stillRunning, toolPlan, toolStep, type CloudMessage, type MsgCardAsk, type MsgCardPlan, type MsgCardStep, type TurnLiveRun } from "@hx-aioa/protocol";
import { turnSteps as stepsPoint } from "../ctx/grant-points";
import type { Core } from "../core";
import type { BridgeWatch } from "./bridge-watch";

// 盯梢把网关回合过程映射上回合卡 (#2444 续, 设计 v5 turn 第 6 节第 3 项, 切点 agent.turn.steps): 本回合的工具调用成步骤 (带 id, 原地改), 待办类工具输入成计划, 等输入 / asks 成等批准;
// 不另起写: 随这一轮本来就有的动态 (live) 一起改卡, 只发实时帧不落库; 没变不发, 同一回合 2 秒内最多一次 (hxoad 有变化就回调)
export const RUN_PUSH_GAP_MS = 2000;

/** 本回合此刻的过程: steps 是本回合各条里带 id 的工具调用 (只有工具没正文的那条不会整段接上, 也在这里上卡; 没 id 的等写完整段接, 免得重复), plan 是最后一次待办类工具输入, ask 是游标后还在生成那条在等批准。 */
export type TurnRunNow = { steps: MsgCardStep[]; plan: MsgCardPlan | null; ask: MsgCardAsk | null };
/** 盯梢行上记的上次推过的过程 (只在内存): key 是指纹 (不含时间), at 是推的时刻, ask 是卡上有没有等批准。 */
export type RunMark = { key: string; at: number; ask: boolean };

/** mid 那次转发之后到下一条用户消息为止是本回合; cur 是盯梢游标 (还在生成的那条在它之后)。认不出 mid 时从游标起。 */
export function turnRunNow(list: readonly CloudMessage[], mid: string, cur: string): TurnRunNow {
  const sorted = [...list].sort((a, b) => a.createdAt - b.createdAt);
  const id = listId([...list], mid);
  const from = sorted.findIndex((m) => m.id === (id || cur));
  const turn: CloudMessage[] = [];
  for (const m of sorted.slice(from + 1)) {
    if (m.role === "user") break;
    turn.push(m);
  }
  const at = turn.findIndex((m) => m.id === cur);
  const live = turn.slice(at + 1).find(stillRunning);
  const steps = turn.flatMap((m) => m.blocks.flatMap((b) => (b.type === "tool" && b.id ? [toolStep(b)] : [])));
  return { steps, plan: toolPlan(turn), ask: live ? cloudAskOf(live) : null };
}

/** 切点 agent.turn.steps: 网关会话里这一回合 -> 卡上的过程; core 是 turnRunNow。 */
export const turnSteps = (core: Core, x: { uid: string; gateway: string; mid: string; cur: string; list: readonly CloudMessage[] }): Promise<TurnRunNow> => stepsPoint(core, x, async (y) => turnRunNow(y.list, y.mid, y.cur));

const keyOf = (r: TurnRunNow): string => JSON.stringify([r.steps, r.plan, r.ask && { title: r.ask.title, id: r.ask.id, why: r.ask.why }]);

/** 这一轮要随动态带上的过程: 和上次推的一样或离上次不到 2 秒 (要落定的那轮 last 不等) 返回 null (不记, 下一轮再推); 计划只在有时带 (不因翻页看不到就清), 等批准没了且卡上有才清。 */
export function runDelta(mark: RunMark | undefined, r: TurnRunNow, now: number, last = false): { run: TurnLiveRun; mark: RunMark } | null {
  const key = keyOf(r);
  if (key === mark?.key || (mark && !last && now - mark.at < RUN_PUSH_GAP_MS)) return null;
  const ask = r.ask ? { ask: { ...r.ask, at: now } } : mark?.ask ? { ask: null } : {};
  return { run: { ...(r.steps.length ? { steps: r.steps } : {}), ...(r.plan ? { plan: r.plan } : {}), ...ask }, mark: { key, at: now, ask: !!r.ask } };
}

/** 动态与过程一起写上回合卡 (一次 agent.mention.reply 的 live 步); 都没变不写。list 为 null 是这次没取会话, 只看动态; last 是接着就落定, 动态不动, 只带最后的步骤与计划。 */
export async function pushDoing(core: Core, w: BridgeWatch, cur: BridgeWatch, live: string, list: readonly CloudMessage[] | null, now: number, last: boolean): Promise<BridgeWatch> {
  const doing = last ? (w.doing ?? "") : live;
  const d = list ? runDelta(w.run, await turnSteps(core, { uid: w.uid, gateway: w.gateway, mid: w.mid, cur: cur.cur, list }), now, last) : null;
  const run = d && Object.keys(d.run).length ? d.run : undefined;
  if (doing === (w.doing ?? "") && !run) return d ? { ...cur, run: d.mark } : cur;
  if (!(await core.ctx.bridgeDoing(w.gateway, w.mid, doing, run))) return cur;
  return { ...cur, doing, ...(d ? { run: d.mark } : {}) };
}
