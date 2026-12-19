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
