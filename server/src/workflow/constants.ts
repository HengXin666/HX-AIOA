import type { FlowConfirm } from "@hx-aioa/protocol";

// 独立评审节点 (#769) 的服务端常量与报错
export const WF_START = "agent.workflow.start";
export const WF_VERDICT = "agent.workflow.verdict";
export const WF_ROUTE = "agent.workflow.route";
export const PR_COMMENT = "vcs.pr.comment";
export const WF_PROMPT_REVIEW = "workflow-review";
export const WF_PROMPT_ROLLBACK = "workflow-rollback";
export const WF_STATE_STARTED = "started";
export const WF_STATE_SETTLED = "settled";
export const WF_STATE_FAILED = "failed";
// 正文上限: 交接物 diff 截到 60 KB, 加上 issue 正文与改动文件留余量
export const WF_BODY_MAX = 1_000_000;
export const WF_ALERT_SOURCE = { id: "system:workflow", name: "独立评审节点", icon: "github" };
export const ERR_WF_OFF = "服务端没配 WORKFLOW_HOOK_SECRET, 评审节点未开启";
export const ERR_WF_SIG = "签名不对或时间戳超过 5 分钟";
export const ERR_WF_BODY = "正文太大";
export const ERR_WF_JSON = "正文不是 JSON";
export const ERR_WF_DAILY = "最近 24 小时的评审次数到上限了";
export const ERR_WF_REVIEWER = "评审 Agent 的令牌不存在或已过期";
export const ERR_WF_GATEWAY = "评审 Agent 没有接网关账号, 开不了新对话";
export const ERR_WF_STORE = "这个实例没有评审运行记录";
export const WF_NO_ISSUE = "(PR 正文没有 Closes / Refs 的 issue)";
export const WF_ISSUE_SEP = "\n\n---\n\n";
// 工作流插件的数据放插件自己的 D1 (WORKFLOW_DB, #1440), 不进 Hub; 表名带 aioa_ 前缀
export const FLOW_T = "aioa_flow";
export const FLOW_RUN_T = "aioa_flow_run";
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
