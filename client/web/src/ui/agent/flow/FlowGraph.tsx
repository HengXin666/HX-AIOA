import { createRegistry, defineTypes, type BlueprintGraph } from "@hx/ui/blueprint";
import { Blueprint } from "@hx/ui/blueprint/ui";
import { useMemo } from "react";
import { STAGES, STATE_TEXT, type StageId, type StageState } from "./flow-model";

// 阶段图画在 HX-UI 蓝图上 (#768 主人定的方向): 每个阶段一个节点, 白线是控制流, 评审 "需改" 连回开发
const STEP_X = 230;
const ROW_N = 4;
const ROW_GAP = 170;
const ROW_Y = 80;
const BACK_Y = ROW_Y + ROW_GAP + 20;
const ALERT_GAP = 80;
const types = defineTypes({});
const NODES = [
  types.defineNode({ id: "wf.trigger", title: "PR 事件", category: "工作流", kind: "event", outputs: [{ id: "then", type: "exec" }] }),
  types.defineNode({ id: "wf.stage", title: "阶段", category: "工作流", kind: "function", inputs: [{ id: "in", type: "exec" }], outputs: [{ id: "pass", type: "exec", label: "通过" }] }),
  // 还没接上的阶段换一种节点 (灰色头), 一眼和接上的分开
  types.defineNode({ id: "wf.off", title: "未接入", category: "工作流", kind: "default", inputs: [{ id: "in", type: "exec" }], outputs: [{ id: "pass", type: "exec", label: "通过" }] }),
  types.defineNode({
    id: "wf.review",
    title: "独立评审",
    category: "工作流",
    kind: "function",
    inputs: [{ id: "in", type: "exec" }],
    outputs: [
      { id: "pass", type: "exec", label: "通过" },
      { id: "changes", type: "exec", label: "需改" },
      { id: "alert", type: "exec", label: "第 3 次需改" },
    ],
  }),
  types.defineNode({ id: "wf.alert", title: "告警到群", category: "工作流", kind: "function", inputs: [{ id: "in", type: "exec" }] }),
  types.defineNode({ id: "wf.back", title: "退回作者修, 修完再评", category: "工作流", kind: "function", inputs: [{ id: "in", type: "exec" }] }),
];
const registry = createRegistry(types, NODES);

function graphOf(states: Record<StageId, StageState>): BlueprintGraph {
  const nodes = STAGES.map((s, i) => ({
    id: s.id,
    type: s.id === "review" ? "wf.review" : states[s.id] === "off" ? "wf.off" : "wf.stage",
    // 两行排: 触发 + 调研 开发 测试 在上, 提 PR 评审 合入在下, 默认缩放下字读得清
    x: ((i + 1) % ROW_N) * STEP_X,
    y: ROW_Y + Math.floor((i + 1) / ROW_N) * ROW_GAP,
    title: `${s.title} · ${STATE_TEXT[states[s.id]]}`,
    comment: s.does,
    commentPinned: true,
  }));
  const edges = [
    { id: "e0", from: { node: "trigger", pin: "then" }, to: { node: "research", pin: "in" } },
    ...STAGES.slice(1).map((s, i) => ({ id: `e${i + 1}`, from: { node: STAGES[i]!.id, pin: "pass" }, to: { node: s.id, pin: "in" } })),
    // 需改退回作者会话修 (#769), 画成单独一个节点, 不连回开发 (连回去是环, 蓝图会标环路警告)
    { id: "back", from: { node: "review", pin: "changes" }, to: { node: "back", pin: "in" } },
    { id: "warn", from: { node: "review", pin: "alert" }, to: { node: "alert", pin: "in" } },
  ];
  return {
    nodes: [{ id: "trigger", type: "wf.trigger", x: 0, y: ROW_Y }, ...nodes, { id: "back", type: "wf.back", x: 3 * STEP_X, y: BACK_Y }, { id: "alert", type: "wf.alert", x: 3 * STEP_X, y: BACK_Y + ALERT_GAP }],
    edges,
    meta: { name: "评审流水线" },
  } as BlueprintGraph;
}

/** 只读阶段图; 节点标题带状态 (未接入 / 待触发 / 进行中 / 通过 / 需改)。 */
export function FlowGraph({ states }: { states: Record<StageId, StageState> }) {
  const graph = useMemo(() => graphOf(states), [states]);
  return (
    <div className="h-[420px] overflow-hidden rounded-xl border border-border" data-testid="flow-graph">
      <Blueprint registry={registry} value={graph} readOnly minimap={false} issues={false} toolbar={false} breadcrumb={false} placeKeys={false} className="h-full" aria-label="工作流阶段图" />
    </div>
  );
}
