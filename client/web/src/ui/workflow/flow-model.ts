import { FLOW_CHANGES, FLOW_IN, FLOW_KINDS, FLOW_NODE_TYPES, FLOW_OTHER, FLOW_PASS, FLOW_THEN, type CtxChatBot, type FlowGraph, type FlowKind, type FlowNodeType, type FlowRunState, type FlowSession, type FlowStepState, type FlowTriggerMode } from "@hx-aioa/protocol";
import { createRegistry, defineTypes, type BlueprintGraph, type ParamDef, type Registry } from "@hx/ui/blueprint";

// 编排器 (#819) 的纯逻辑: 蓝图节点表照协议 FLOW_KINDS 生成, 图在协议形状与蓝图形状之间换, 状态文字

const PIN_LABEL: Record<string, string> = { [FLOW_IN]: "进入", [FLOW_THEN]: "完成", [FLOW_PASS]: "通过", [FLOW_CHANGES]: "需改", [FLOW_OTHER]: "都不是" };
// 节点头的颜色按种类分开: 触发红, Agent 蓝, 判断灰, 发到群青, 等我确认紫
const KIND_OF: Record<FlowKind, "event" | "function" | "flow" | "cast" | "macro"> = { trigger: "event", agent: "function", judge: "flow", post: "cast", confirm: "macro" };
const TRIGGER_OPTIONS = (["manual", "keyword"] as const).map((v) => ({ value: v, label: v === "manual" ? "手动运行" : "关键词" }));

/** 节点体上直接看到的参数: Agent 节点是谁做, 触发是怎么触发; 多行的提示词只在右栏改 (节点上的单行框会吞掉换行)。 */
function paramsOf(kind: FlowKind, bots: readonly CtxChatBot[]): ParamDef[] {
  if (kind === "agent") return [{ id: "agent", label: "谁做", kind: "select", default: "", options: [{ value: "", label: "未选" }, ...bots.filter((b) => b.mode === "bridge" && b.joined).map((b) => ({ value: b.id.replace(/^ctx:/, ""), label: b.name }))] }];
  if (kind === "trigger") return [{ id: "mode", label: "触发", kind: "select", default: "manual", options: TRIGGER_OPTIONS }, { id: "keyword", label: "关键词", kind: "text", default: "" }];
  return [];
}

/** 蓝图节点表照协议 FLOW_KINDS 生成; bots 是本群在读的 Agent, Agent 节点体上的下拉照它列。 */
export function flowRegistry(bots: readonly CtxChatBot[]): Registry {
  const types = defineTypes({});
  return createRegistry(
    types,
    FLOW_NODE_TYPES.map((t) => {
      const k = FLOW_KINDS[t];
      return types.defineNode({ id: t, title: k.title, category: "工作流", kind: KIND_OF[k.kind], params: paramsOf(k.kind, bots), inputs: k.input ? [{ id: FLOW_IN, type: "exec" as const, label: PIN_LABEL[FLOW_IN] }] : [], outputs: k.outs.map((id) => ({ id, type: "exec" as const, label: PIN_LABEL[id] ?? id })) });
    }),
  );
}

// 界面部位 (#578): 插件与内部源码按这些 id 叠皮; 服务端切点 workflow.node.kinds 决定节点库里有哪些
export const FLOW_POINT = { list: "ui.workflow.list", palette: "ui.workflow.palette", canvas: "ui.workflow.canvas", details: "ui.workflow.details", runs: "ui.workflow.runs" } as const;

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
