// 时间线 (归约 + 渲染) 用的常量与文案: 对齐 t3code acp adapter 的中断 / 未完成结束 / 工具收尾
export const STOP_CANCELLED = "cancelled";
// 新一轮开始时上一轮还没回包, 或探针重启: 这一轮被打断 (不是 "已处理")
export const STOP_INTERRUPTED = "interrupted";
export const STOP_ERROR = "error";
// 探针重启时给没结束的一轮记的标记 (params.reason = probe_restart)
export const HX_INTERRUPTED = "_hx/interrupted";
export const REASON_PROBE_RESTART = "probe_restart";
export const TXT_PROBE_RESTART = "探针重启, 这一轮被中断";
export const TXT_TURN_INTERRUPTED = "这一轮被中断";
export const TXT_AGENT_EXITED = "Agent 进程已退出, 下次发消息会自动重启";
// 发了停止还在等 Agent 收尾 (探针 info.stopping)
export const TXT_STOPPING = "正在停止";
// 断线超过 CONN_LOST_MS (conn.lost): 这一轮的状态已不可信, 停掉 "工作中" 计时, 连回后按真实状态恢复
export const STOP_LOST = "lost";
export const TXT_CONN_LOST = "与主机的连接断开了, 这一轮的进度暂时看不到, 连回后自动更新";
// 原会话恢复不了, 探针开了新会话并交接 (_hx/handoff 的 params.reason, 同 tools/probe-agent-const.mjs)
export const REASON_RESUME_FAILED = "resume_failed";
export const TXT_RESUME_FAILED = "原会话没能恢复, 已开新会话并带上之前的对话";

// Agent 自己没做完就结束 (t3code acpUnfinishedStopMessage): 显示原因, 不算成功
export const UNFINISHED_STOP: Record<string, string> = {
  refusal: "Agent 拒绝了这个请求。下一轮不会带上这条消息和它的回复。",
  max_tokens: "回复达到输出 token 上限, Agent 停下了。",
  max_turn_requests: "这一轮的请求次数到了上限, Agent 停下了。",
};
// 这些结束原因在界面上算 "已停止"
export const STOPPED_REASONS = new Set([STOP_CANCELLED, STOP_INTERRUPTED, ...Object.keys(UNFINISHED_STOP)]);

// 工具状态 (ACP ToolCallStatus 加本地的 interrupted)
export const TOOL_PENDING = "pending";
export const TOOL_RUNNING = "in_progress";
export const TOOL_DONE = "completed";
export const TOOL_FAILED = "failed";
export const TOOL_INTERRUPTED = "interrupted";
export const TOOL_OPEN = new Set([TOOL_PENDING, TOOL_RUNNING]);

// 审批结果 (ACP PermissionOptionKind) -> 时间线一行
export const PERM_VERDICT: Record<string, string> = { allow_once: "已允许", allow_always: "总是允许", reject_once: "已拒绝", reject_always: "总是拒绝" };
export const TXT_PERM_CANCELLED = "审批已取消";
export const isReject = (kind: string | undefined): boolean => !!kind && kind.startsWith("reject");

// 模型商的 HTTP 错误被 Agent 当正文发出来 (如 OMP 的 "400 ..." / "(HTTP 429)"): 显示成错误
const HTTP_ERR_HEAD = /^[45]\d\d [A-Z{["]/;
const HTTP_ERR_ANY = /\(HTTP [45]\d\d\b/;
const HTTP_ERR_MAX = 2000;
export const isProviderError = (text: string): boolean => {
  const t = text.trim();
  return t.length > 0 && t.length < HTTP_ERR_MAX && (HTTP_ERR_HEAD.test(t) || HTTP_ERR_ANY.test(t));
};

// 跟随到底: 离底部多少像素以内算 "在底部" (t3code timelineViewport 的 end band)
export const FOLLOW_END_BAND = 96;
