import type { FlowConfirm } from "@hx-aioa/protocol";

// 工作流插件的数据放插件自己的 D1 (WORKFLOW_DB, #1440), 不进 Hub; 表名带 aioa_ 前缀
export const FLOW_T = "aioa_flow";
export const FLOW_RUN_T = "aioa_flow_run";
// 旧独立评审节点 (#769) 的运行记录表: 代码已删, 表留着等主人定要不要删 (#2273)
export const WF_RUN_T = "aioa_wf_run";
// 用户工作流 (#819)
export const FLOW_RUN_START = "workflow.run.start";
export const FLOW_STEP_DISPATCH = "workflow.step.dispatch";
export const FLOW_STEP_DONE = "workflow.step.done";
export const ERR_FLOW_STORE = "这个实例没有工作流存储";
export const ERR_FLOW_GONE = "工作流不存在";
export const ERR_FLOW_OWNER = "只有创建者能改这个工作流";
export const ERR_FLOW_OFF = "工作流已关闭, 先打开再运行";
export const ERR_FLOW_BUSY = "这个工作流还有一次运行没结束";
export const ERR_FLOW_NAME = "名字要 1 到 40 个字";
export const ERR_FLOW_NO_AGENT = "有 Agent 节点还没选 Agent";
export const ERR_FLOW_AGENT_GONE = "选的 Agent 已不在本群, 或不是经网关接入的云 Agent";
export const ERR_FLOW_EMPTY = "触发后面还没连节点";
export const ERR_FLOW_RUN_GONE = "运行记录不存在";
export const ERR_FLOW_RUN_STATE = "这次运行现在不能这样操作";
export const FLOW_NOTE_TURN = "Agent 这一回合出错或没有回复";
export const FLOW_NOTE_STEPS = "走的步数到上限, 停下";
export const flowNoteLoops = (title: string, word: string, n: number) => `「${title}」判为「${word}」已回线 ${n} 次, 到上限停下`;
export const flowNoteOther = (title: string, pass: string, changes: string) => `「${title}」: 上一步的输出里既没有「${pass}」也没有「${changes}」, 停下`;
export const flowNoteStopped = (who: string) => `${who} 停止了这次运行`;
export const flowConfirmText = (c: FlowConfirm) =>
  c.state === "waiting" ? `等 ${c.ownerName} 确认${c.text ? `: ${c.text}` : ""}。点这张卡上的 继续 或 停止` : `${c.byName ?? c.ownerName} ${c.state === "continued" ? "点了继续" : "停止了这次运行"}${c.text ? `: ${c.text}` : ""}`;
export const flowFailText = (note: string) => `运行停下: ${note}`;
