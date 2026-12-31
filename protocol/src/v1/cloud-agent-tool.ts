import type { MsgCardStep } from "./chat-ext";
import { detailLines, MAX_PLAN_ITEMS, TURN_DETAIL_CHARS, type MsgCardAsk, type MsgCardPlan, type MsgCardPlanItem, type MsgCardPlanState } from "./msg-card-run";
import type { CloudMessage, CloudMessageBlock } from "./plugin-cloud-agent";
import { turnVerbOf } from "./turn-verbs";

// 网关工具调用归一时多留的字段 (设计 v5 turn 第 6 节第 2 项): BotArk 有 dispatchId, detail, steps (子任务最近几步), isChildAgent, handle, parentDispatchId,
// url / command 分开, 待办类工具 (update_plan / TodoWrite) 的输入; 原来只留 name / status / summary, 这里补上, 限长
/** 工具块上多留的: id 网关里这次调用的键, detail 细节行, child 是子任务, handle 子任务名, parent 所属那步的 id, todos 待办类工具输入里的清单。 */
export type CloudToolMore = { id?: string; detail?: string[]; child?: boolean; handle?: string; parent?: string; url?: string; command?: string; todos?: MsgCardPlanItem[] };
/** 网关快照里待批准的请求 (BotArk asks: prompt, domain, status); REST 消息现在不带, 带了就认。 */
export type CloudAsk = { id?: string; title: string; domain?: string };

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown, max = TURN_DETAIL_CHARS): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
const URL_MAX = 2000;
const PLAN_STATE: [RegExp, MsgCardPlanState][] = [[/^(completed?|done|finished|success)$/i, "done"], [/^(in_progress|active|running|doing|now|current)$/i, "now"], [/^(failed|error|cancell?ed|blocked)$/i, "err"]];
const planState = (v: string): MsgCardPlanState => PLAN_STATE.find(([re]) => re.test(v))?.[1] ?? "todo";

/** 待办类工具的输入: Claude TodoWrite { todos: [{content, status}] }, Codex update_plan { plan: [{step, status}] }; 输入可能是 JSON 串。 */
export function todoItems(input: unknown): MsgCardPlanItem[] {
  let v = input;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      return [];
    }
  }
  const o = obj(v);
  const list = Array.isArray(o.todos) ? o.todos : Array.isArray(o.plan) ? o.plan : [];
  return list.slice(0, MAX_PLAN_ITEMS).flatMap((x): MsgCardPlanItem[] => {
    const t = obj(x), text = (str(t.content) || str(t.step) || str(t.text) || str(t.title)).replace(/\s+/g, " ");
    return text ? [{ text, state: planState(str(t.status)) }] : [];
  });
}

/** 一条原始工具调用里多留的字段。 */
export function toolMore(t: Obj): CloudToolMore {
  const id = str(t.dispatchId) || str(t.id);
  const sub = Array.isArray(t.steps) ? t.steps.map((x) => (typeof x === "string" ? x : str(obj(x).text) || str(obj(x).title) || str(obj(x).summary))) : [];
  const detail = detailLines(t.detail ?? null).length ? detailLines(t.detail) : detailLines(sub);
  const handle = str(t.handle), parent = str(t.parentDispatchId) || str(t.parentId);
  const url = str(t.url, URL_MAX), command = str(t.command);
  const todos = todoItems(t.input ?? t.arguments ?? t.args);
  return { ...(id ? { id } : {}), ...(detail.length ? { detail } : {}), ...(t.isChildAgent === true ? { child: true } : {}), ...(handle ? { handle } : {}), ...(parent ? { parent } : {}), ...(url ? { url } : {}), ...(command ? { command } : {}), ...(todos.length ? { todos } : {}) };
}

/** 网关快照里的 asks: 只留还在等的 (没写状态的当在等)。 */
export function cloudAsks(v: unknown): CloudAsk[] {
  return (Array.isArray(v) ? v : []).flatMap((x): CloudAsk[] => {
    const a = obj(x), title = str(a.prompt) || str(a.title);
    if (!title || (str(a.status) && !/^(pending|waiting|open)$/i.test(str(a.status)))) return [];
    const id = str(a.id), domain = str(a.domain);
    return [{ title, ...(id ? { id } : {}), ...(domain ? { domain } : {}) }];
  });
}

type ToolBlock = Extract<CloudMessageBlock, { type: "tool" }>;
/** 工具块 -> 卡上的一步 (服务端映射用): 带 id, 种类, 细节与所属那步; 子任务的名字取 handle。 */
export function toolStep(b: ToolBlock): MsgCardStep {
  const kind = turnVerbOf(b.name, !!b.child).kind;
  const summary = b.summary ?? (b.child ? b.handle : undefined);
  return { name: b.name, status: b.status, ...(summary ? { summary } : {}), ...(b.id ? { id: b.id } : {}), kind, ...(b.detail?.length ? { detail: b.detail } : {}), ...(b.parent ? { parent: b.parent } : {}) };
}

/** 一批消息里最后一次待办类工具的清单 (计划来源 todo); 没有返回 null, 不编。 */
export function toolPlan(list: readonly CloudMessage[]): MsgCardPlan | null {
  const tools = list.flatMap((m) => m.blocks.filter((b): b is ToolBlock => b.type === "tool" && !!b.todos?.length));
  const last = tools.at(-1);
  return last?.todos ? { items: last.todos, src: "todo" } : null;
}

const WAITING = /^(waiting_for_input|awaiting_input)$/i;
export const CLOUD_ASK_WAITING = "等待输入";
/** 一条消息在等批准吗: 网关 asks 优先, 否则 jobStatus 是等输入时给一句 (v1 两端只画 "需要你在 Hark 里批准" + 看对话)。 */
export function cloudAskOf(m: CloudMessage): MsgCardAsk | null {
  const a = m.asks?.[0];
  if (a) return { title: a.title, ...(a.id ? { id: a.id } : {}), ...(a.domain ? { why: a.domain } : {}) };
  return m.blocks.some((b) => b.type === "status" && WAITING.test(b.state)) ? { title: CLOUD_ASK_WAITING } : null;
}
