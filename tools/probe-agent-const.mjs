// 探针 Agent GUI (#126) 的常量, 契约见 docs/design/agent-gui-impl.md
export const AGENT_V = 1;
export const AGENT_NAME = "hx-aioa-agent";
export const CLIENT_INFO = { name: "hx-aioa-probe", title: "HX-AIOA", version: "1" };
export const DEFAULT_LISTEN = "127.0.0.1:7841";
export const HOME_PARTS = [".config", "hx-aioa", "agent"];
export const SESSIONS_DIR = "sessions";

export const BATCH_MS = 16;
export const WINDOW_TURNS = 3;
export const WINDOW_BYTES = 256 * 1024;
export const SINCE_MAX_BYTES = 1024 * 1024;
export const CUT_CONTENT_BYTES = 2048;
export const CARD_TOOL_MAX = 2048;
export const FS_READ_MAX = 256 * 1024;
export const DIFF_MAX = 512 * 1024;
export const TREE_MAX = 2000;
export const RECENT_DIRS = 20;
export const INDEX_MAX = 50;
export const STATS_MS = 1000;
// ag_index: 最后一次变化后 5 秒再发 (trailing 合并), 一直在变最迟 20 秒发一次; 上下文占比只报分档
export const INDEX_MERGE_MS = 5000;
export const INDEX_MAX_WAIT_MS = 20_000;
export const CTX_BANDS = [0.5, 0.8, 0.95];
export const SAVE_MS = 1000;
export const HELLO_TIMEOUT_MS = 10_000;
// 首次 npx 下载适配器 (dsh 还要拉私有运行时) 可能要几分钟
export const INIT_TIMEOUT_MS = 300_000;
export const NEW_TIMEOUT_MS = 120_000;
// ACP authenticate 可能要等用户在浏览器里完成 OAuth
export const AUTH_TIMEOUT_MS = 300_000;
// session/new 要求登录后, 留着那个 Agent 进程等 agent/authenticate 的时长
export const AUTH_WAIT_MS = 10 * 60_000;
export const KILL_GRACE_MS = 3000;
export const STDERR_TAIL = 4096;
// 进程退出后最多等 stderr 读完这么久再组装退出原因
export const STDERR_DRAIN_MS = 250;
// 发了 session/cancel 这么久还没等到 prompt 回包: 合成 cancelled 回包并结束进程 (t3code defaultCancelTimeout)
export const CANCEL_TIMEOUT_MS = 15_000;
// 单个直连积压超过这么多字节: 关掉 (1013) 让客户端带 since 重连
export const WS_BACKLOG_MAX = 4 * 1024 * 1024;
export const TERM_OUTPUT_MAX = 1024 * 1024;
export const TERM_KEEP = 50;
export const WS_MAX_MSG = 8 * 1024 * 1024;
// 排队消息 (#193): 条数, 单条与整个队列的 JSON 大小上限 (队列整个随 queue 帧下发)
export const QUEUE_MAX = 50;
export const QUEUE_BYTES_MAX = 2 * 1024 * 1024;
export const QUEUE_TOTAL_MAX = 6 * 1024 * 1024;
export const WS_PING_MS = 30_000;
export const WS_DEAD_MS = 75_000;
export const DEFLATE_MIN = 512;

export const BY_DESKTOP = "desktop";
export const BY_HUB = "hub";
export const BY_AGENT = "agent";
export const DIR_IN = "in";
export const DIR_OUT = "out";
export const JSONRPC = "2.0";
export const OUTCOME_SELECTED = "selected";
export const OUTCOME_CANCELLED = "cancelled";
export const KIND_REJECT_ONCE = "reject_once";
export const PUSH_QUIET = "quiet";
export const PUSH_NONE = "none";
export const PUSH_NORMAL = "normal";
export const WATCH_PUSH = [PUSH_QUIET, PUSH_NONE, PUSH_NORMAL];
export const USAGE_LIMIT = "usage_limit";
export const AUTH_REQUIRED = "auth_required";
// ACP: 需要认证的错误码 (-32000) 或错误文本像 "Authentication required"
export const ACP_AUTH_CODE = -32000;
export const AUTH_RE = /auth(entication)?[\s_-]*required|not\s+(logged|signed)\s+in|unauthenticated|login\s+required|未登录|需要登录/i;
export const USAGE_LIMIT_RE = /usage.?limit|rate.?limit|quota|insufficient.?(balance|credit)|\b429\b|额度|限额/i;

export const ST = { starting: "starting", running: "running", waiting: "waiting", idle: "idle", error: "error", closed: "closed" };

export const M = {
  init: "initialize",
  auth: "authenticate",
  newSession: "session/new",
  load: "session/load",
  resume: "session/resume",
  prompt: "session/prompt",
  cancel: "session/cancel",
  update: "session/update",
  perm: "session/request_permission",
  setMode: "session/set_mode",
  setModel: "session/set_model",
  setConfig: "session/set_config_option",
};
export const U = {
  message: "agent_message_chunk",
  thought: "agent_thought_chunk",
  user: "user_message_chunk",
  tool: "tool_call",
  toolUpdate: "tool_call_update",
  usage: "usage_update",
  mode: "current_mode_update",
  config: "config_option_update",
  info: "session_info_update",
  commands: "available_commands_update",
};
// 恢复 (load / resume) 期间只保留这些元数据更新, 回放的消息, 思考, 工具, 计划不再记 (t3code isStartupMetadataUpdate)
export const META_UPDATES = new Set([U.mode, U.config, U.commands]);
export const STOP_CANCELLED = "cancelled";
export const EDIT_KINDS = new Set(["edit", "delete", "move"]);
export const SKIP_DIRS = new Set([".git", "node_modules"]);

const NPX = "npx";
const YES = "-y";
export const PRESETS = [
  { id: "claude", name: "Claude Code", kind: "claude", cmd: NPX, args: [YES, "@agentclientprotocol/claude-agent-acp"] },
  { id: "codex", name: "Codex", kind: "codex", cmd: NPX, args: [YES, "@agentclientprotocol/codex-acp"] },
  { id: "dsh", name: "DSH", kind: "dsh", cmd: NPX, args: [YES, "@openma/deepseek-harness-acp"] },
  // oh-my-pi 自带 ACP 服务端, 不用适配器; 只在本机装了 omp 时写入
  { id: "omp", name: "OMP", kind: "omp", cmd: "omp", args: ["acp"], needs: "omp" },
];
export const INSTANCE_KINDS = ["claude", "codex", "dsh", "omp", "custom"];

// worktreeCleanup: off / merged (闲了 worktreeIdleDays 天且分支已并进基分支, 干净的 worktree 自动删)
export const DEFAULT_SETTINGS = { watchPush: PUSH_QUIET, quietRepushSec: 60, worktreeCleanup: "off", worktreeIdleDays: 7 };

const HIGH = "high";
const MID = "mid";
// 风险档只决定在哪答, 不替用户答; match 是不区分大小写的正则, 对 标题 + 内容 + 路径 匹配
export const DEFAULT_RULES = {
  v: 1,
  rules: [
    { level: HIGH, kind: "delete", why: "删除文件" },
    { level: HIGH, match: "(^|[\\s;&|(])rm\\s", why: "rm 删除" },
    { level: HIGH, match: "git\\s+push\\s+.*(--force|-f\\b)", why: "强制推送" },
    { level: HIGH, match: "(^|[\\s;&|(])sudo\\s", why: "sudo 提权" },
    { level: HIGH, match: "\\.env\\b|\\.ssh\\b|id_rsa|id_ed25519|\\.pem\\b", why: "碰到密钥或 .env" },
    { level: HIGH, match: "systemctl\\s+(restart|stop)", why: "重启服务" },
    { level: MID, match: "\\b(npm|pnpm|yarn|pip3?|cargo|go)\\s+(install|i|add|get)\\b", why: "安装依赖" },
    { level: MID, match: "\\b(curl|wget)\\s", why: "联网下载" },
    { level: MID, match: "git\\s+commit\\b", why: "git 提交" },
    { level: MID, kind: "fetch", why: "联网访问" },
    { level: MID, outside: true, why: "写工作区外" },
  ],
};
export const RISK_ORDER = ["low", MID, HIGH];
// 会话中途换 Agent 记进日志的标记 (网页按它显示切换行, 起新 Agent 前先换选项, 失败时换回)
export const HANDOFF = { start: "_hx/handoff_start", done: "_hx/handoff", failed: "_hx/handoff_failed", meta: "hxHandoff" };
// 恢复不了只能开新会话时交接的原因; 探针重启时没回包的那一轮记 _hx/interrupted
export const REASON_RESUME_FAILED = "resume_failed";
export const REASON_PROBE_RESTART = "probe_restart";
export const INTERRUPTED = "_hx/interrupted";
// 运行中又来的 session/prompt 改进探针排队, 回包 result 里带这个键 (值是排队条目 id)
export const QUEUED_KEY = "hxQueued";
export const TXT_CANCEL_KILLED = "Agent 没响应停止, 已结束进程";
