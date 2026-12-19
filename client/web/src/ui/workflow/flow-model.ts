import { FLOW_CHANGES, FLOW_IN, FLOW_KINDS, FLOW_NODE_TYPES, FLOW_OTHER, FLOW_PASS, FLOW_THEN, FLOW_TRIGGER, type FlowGraph, type FlowNodeType, type FlowRunState, type FlowSession, type FlowStepState, type FlowTriggerMode } from "@hx-aioa/protocol";
import { createRegistry, defineTypes, type BlueprintGraph } from "@hx/ui/blueprint";

// 编排器 (#819) 的纯逻辑: 蓝图节点表照协议 FLOW_KINDS 生成, 图在协议形状与蓝图形状之间换, 状态文字

const PIN_LABEL: Record<string, string> = { [FLOW_THEN]: "完成", [FLOW_PASS]: "通过", [FLOW_CHANGES]: "需改", [FLOW_OTHER]: "都不是" };
const KIND_OF: Record<string, "event" | "function" | "flow"> = { trigger: "event", judge: "flow" };
const types = defineTypes({});
export const FLOW_REGISTRY = createRegistry(
  types,
  FLOW_NODE_TYPES.map((t) => {
    const k = FLOW_KINDS[t];
    return types.defineNode({ id: t, title: k.title, category: "工作流", kind: KIND_OF[k.kind] ?? "function", inputs: k.input ? [{ id: FLOW_IN, type: "exec" as const }] : [], outputs: k.outs.map((id) => ({ id, type: "exec" as const, label: PIN_LABEL[id] ?? id })) });
  }),
);

/** 节点库: 触发每张图只有一个, 不在库里。 */
export const PALETTE: FlowNodeType[] = FLOW_NODE_TYPES.filter((t) => t !== FLOW_TRIGGER);
export const PALETTE_HINT: Record<FlowNodeType, string> = {
  "wf.trigger": "手动运行或群里有人说关键词",
  "wf.agent": "在群里 @ 一个云 Agent, 带上提示词",
  "wf.judge": "看上一步的回复走 通过 / 需改",
  "wf.post": "把一段文字发进群",
  "wf.confirm": "停住, 等你点继续",
};

export const toBlueprint = (g: FlowGraph): BlueprintGraph => ({ nodes: g.nodes, edges: g.edges }) as BlueprintGraph;

/** 蓝图里编辑过的图换回协议形状: 只留节点种类认得的, 注释与变量不存。 */
export function fromBlueprint(g: BlueprintGraph): FlowGraph {
  const nodes = g.nodes.flatMap((n) => ((FLOW_NODE_TYPES as readonly string[]).includes(n.type) ? [{ id: n.id, type: n.type as FlowNodeType, x: Math.round(n.x), y: Math.round(n.y), ...(n.title ? { title: n.title } : {}), ...(n.values ? { values: { ...n.values } } : {}) }] : []));
  const ids = new Set(nodes.map((n) => n.id));
  const edges = g.edges.filter((e) => ids.has(e.from.node) && ids.has(e.to.node)).map((e) => ({ id: e.id, from: { node: e.from.node, pin: e.from.pin }, to: { node: e.to.node, pin: e.to.pin } }));
  return { nodes, edges };
}

/** 两张图存起来是不是一样 (未保存的点)。 */
export const sameGraph = (a: FlowGraph, b: FlowGraph): boolean => JSON.stringify(a) === JSON.stringify(b);

export const RUN_TEXT: Record<FlowRunState, string> = { running: "进行中", waiting: "等你确认", done: "完成", failed: "停下", stopped: "已停止" };
export const STEP_TEXT: Record<FlowStepState, string> = { running: "进行中", waiting: "等你确认", done: "完成", failed: "失败" };
export const RUN_BADGE: Record<FlowRunState | FlowStepState, "default" | "secondary" | "destructive" | "outline"> = { running: "secondary", waiting: "outline", done: "default", failed: "destructive", stopped: "outline" };
export const TRIGGER_TEXT: Record<FlowTriggerMode, string> = { manual: "手动运行", keyword: "关键词" };
export const SESSION_TEXT: Record<FlowSession, string> = { resume: "接着上次", fresh: "新开对话" };
export const RUNS_PARAM = "runs";

/** 一行运行的时刻: 月日 时分。 */
export const when = (at: number): string => new Date(at).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

/** 耗时: 秒 / 分。 */
export function took(at: number, end?: number): string {
  if (!end) return "";
  const s = Math.max(0, Math.round((end - at) / 1000));
  return s < 60 ? `${s} 秒` : `${Math.round(s / 60)} 分`;
}
