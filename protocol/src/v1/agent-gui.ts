// Agent GUI (#126): 浏览器直连探针 (ACP 原样) 与经 Hub 的少量帧 (会话索引, 审批, 配对), 契约见 docs/design/agent-gui-impl.md
export const PATH_AGENT_GUI = "/api/agent-gui";
export const PATH_AGENT_GUI_PAIR = `${PATH_AGENT_GUI}/pair`;
export const PATH_AGENT_GUI_INBOX = `${PATH_AGENT_GUI}/inbox`;
export const AG_PROTOCOL_V = 1;
export const AG_DEFAULT_PORT = 7841;
export const AG_PAIR_TIMEOUT_MS = 10_000;
// 待审批卡片: 答复 / 撤回后 24 小时清理, 一直没人答的 7 天清理
export const AG_DONE_TTL_MS = 24 * 3600_000;
export const AG_OPEN_TTL_MS = 7 * 24 * 3600_000;
// 静默推送后多久探针以 quiet:false 重发
export const AG_QUIET_REPUSH_SEC = 60;
// ag_index 合并: 最后一次变化后再等这么久才发 (trailing), 一直在变也最迟这么久发一次
export const AG_INDEX_MERGE_MS = 5000;
export const AG_INDEX_MAX_WAIT_MS = 20_000;
// 会话索引里的上下文占比只报分档 (档下限), 跨档才触发上报: <50% 报 0, 其余报 0.5 / 0.8 / 0.95
export const AG_CTX_BANDS = [0.5, 0.8, 0.95] as const;
// Hub 转出 ag_answer 后等探针 ag_ack 的时长 (只在内存, 超时丢弃)
export const AG_ACK_TIMEOUT_MS = 30_000;

export const AG_MAX_ID = 128;
export const AG_MAX_TITLE = 300;
export const AG_MAX_PATH = 1024;
export const AG_MAX_TOOL_CONTENT = 2048;
export const AG_MAX_TEXT = 1000;
export const AG_MAX_ANSWER_TEXT = 4000;
export const AG_MAX_WHY = 8;
export const AG_MAX_OPTIONS = 8;
export const AG_MAX_LOCATIONS = 20;
export const AG_MAX_SESSIONS = 200;
// 路线也进探针连接的 attachment (主机卡片), 条数与长度都要小
export const AG_MAX_ROUTES = 4;
export const AG_MAX_URL = 120;
const MAX_SHORT = 64;
const MAX_JWK_PART = 128;

export const AG_ROUTE_KINDS = ["local", "lan", "tunnel"] as const;
export type AgRouteKind = (typeof AG_ROUTE_KINDS)[number];
export const AG_SESSION_STATES = ["starting", "running", "waiting", "idle", "error", "closed"] as const;
export type AgSessionState = (typeof AG_SESSION_STATES)[number];
export const AG_INSTANCE_KINDS = ["claude", "codex", "dsh", "omp", "custom"] as const;
export type AgInstanceKind = (typeof AG_INSTANCE_KINDS)[number];
// 预设种类的启动命令与终端登录说明 (#1144 第 3 轮): 新增预设只加这一行, 设置页预设, 上手指引, 未登录卡都读它, 调用方不按种类写分支
export type AgInstancePreset = { name: string; cmd: string; args: readonly string[]; login: { cmd: string; hint: string; note: string } };
export const AG_INSTANCE_PRESETS = {
  claude: { name: "Claude Code", cmd: "npx", args: ["-y", "@agentclientprotocol/claude-agent-acp"], login: { cmd: "claude", hint: "claude 后输入 /login", note: "进去后输入 /login" } },
  codex: { name: "Codex", cmd: "npx", args: ["-y", "@agentclientprotocol/codex-acp"], login: { cmd: "codex login", hint: "codex login", note: "" } },
  dsh: { name: "DSH", cmd: "npx", args: ["-y", "@openma/deepseek-harness-acp"], login: { cmd: "dsh", hint: "dsh (登录或配好 key)", note: "先在终端里能正常对话 (登录或配好 key)" } },
  omp: { name: "OMP", cmd: "omp", args: ["acp"], login: { cmd: "omp", hint: "omp 后输入 /login (或在 ~/.omp 配好 key)", note: "进去后输入 /login, 或在 ~/.omp 配好 key; 自带 ACP, 不用下载适配器" } },
} as const satisfies Record<Exclude<AgInstanceKind, "custom">, AgInstancePreset>;
const PRESET_OF: Partial<Record<AgInstanceKind, AgInstancePreset>> = AG_INSTANCE_PRESETS;
/** 终端里怎么登录: 预设按表, 自定义 (表里没有) 按命令。 */
export const agLoginHint = (inst?: { kind: AgInstanceKind; cmd: string; name: string }): string => (inst && PRESET_OF[inst.kind]?.login.hint) || `${inst?.cmd || inst?.name || "<agent>"} login`;
export const AG_RISKS = ["low", "mid", "high"] as const;
export type AgRisk = (typeof AG_RISKS)[number];
export const AG_WATCH_PUSH = ["quiet", "none", "normal"] as const;
export type AgWatchPush = (typeof AG_WATCH_PUSH)[number];
// 探针报的撤回来源 / Hub 广播给客户端的撤回来源
export const AG_PROBE_BY = ["desktop", "agent"] as const;
export type AgProbeBy = (typeof AG_PROBE_BY)[number];
export const AG_UNREQ_BY = ["desktop", "phone", "web", "agent"] as const;
export type AgUnreqBy = (typeof AG_UNREQ_BY)[number];
// 探针对 Hub 转来的答复的确认: hub = 这次答复生效; 其余 = 已被别处答了 / Agent 取消了, 以它为准
export const AG_ACK_BY = ["hub", "desktop", "agent"] as const;
export type AgAckBy = (typeof AG_ACK_BY)[number];
// 主机声明了 agent 但 Hub 不放行的原因: scope = key 缺 probe:agent
export const AG_DENIED = ["scope"] as const;
export type AgDenied = (typeof AG_DENIED)[number];
export const AG_SCOPE = "probe:agent";

export type AgRoute = { kind: AgRouteKind; url: string };
export type AgPublicJwk = { kty: "EC"; crv: "P-256"; x: string; y: string };
// fs / terminal: 是否把读写文件, 跑终端命令的能力声明给 Agent (ACP clientCapabilities), 没写 = 开; 关掉的探针不声明, 也拒绝对应请求
export type AgInstance = { id: string; name: string; kind: AgInstanceKind; cmd: string; args: string[]; env?: Record<string, string>; model?: string; mode?: string; fs?: boolean; terminal?: boolean };
export type AgSessionInfo = {
  id: string;
  instance: string;
  agent: string;
  title: string;
  cwd: string;
  state: AgSessionState;
  created: number;
  updated: number;
  ctx?: number;
  pending: number;
  adds?: number;
  dels?: number;
  // 刚换过 Agent (或恢复失败只能开新会话, reason=resume_failed)、还没发下一条消息时: 从哪个 Agent 换过来, 交接标记在日志里的 seq
  handoff?: { from: string; seq: number; reason?: string };
  // 跨 CLI 编排 (#192) 派出的子会话: 父会话 id 与父会话的 Agent 名
  parent?: AgOrchParent;
  // 发了停止 (session/cancel) 还在等 Agent 收尾: state 仍是 running; 超过 AG_CANCEL_TIMEOUT_MS 探针结束进程
  stopping?: boolean;
  // 正在换 Agent (hx session/switch, 新 Agent 还没就绪): 期间发的消息进探针队列, 换完按顺序发出; 网页据此显示 "正在换 Agent" 与目标的权限模式
  switching?: AgSwitching;
  err?: string;
  // err 的结构化部分: 额度用完 (AG_ERR_USAGE_LIMIT) 时探针从错误文本解析出的恢复时间 (毫秒时间戳, 解析不出没有)
  errInfo?: AgErrInfo;
  modes?: unknown;
  models?: unknown;
  caps?: unknown;
};
// to: 目标 Agent 名; mode / modeName: 带过去的权限模式 (id 与显示名, 网页换 Agent 时传 modeShow)
export type AgSwitching = { to: string; mode?: string; modeName?: string };
export const AG_ERR_USAGE_LIMIT = "usage_limit";
export type AgErrInfo = { kind: typeof AG_ERR_USAGE_LIMIT; resetAt?: number };
export type AgSettings = { watchPush: AgWatchPush; quietRepushSec: number; worktreeCleanup?: "off" | "merged"; worktreeIdleDays?: number };
export type AgDevice = { id: string; name: string; pub: JsonWebKey; added: number; last?: number };
export type AgPermOption = { optionId: string; kind: string; name: string };
export type AgCard = {
  rid: string;
  sid: string;
  host: string;
  agent: string;
  title: string;
  cwd: string;
  branch?: string;
  at: number;
  tool: { kind: string; title: string; content: string; locations: string[] };
  goal: string;
  last: string;
  risk: AgRisk;
  why: string[];
  changed: number;
  options: AgPermOption[];
  quiet?: boolean;
};
// Hub 里的会话索引 (只放内存)
export type AgIndexItem = { id: string; agent: string; title: string; state: AgSessionState; ctx?: number; pending: number; updated: number };
// denied: 主机本地开了 Agent 但 key 缺 probe:agent, 此时 routes / sessions 为空 (Web 显示 "开启" 按钮, 调 PATH_PROBE_SCOPE)
export type AgHost = { subject: string; online: boolean; routes: AgRoute[]; sessions: AgIndexItem[]; denied?: AgDenied };
// 探针在 host info 里声明 (AIOA_AGENT=1 时); denied 只由 Hub 写 (探针报的会被丢掉), 写了 denied 时 routes 为空
export type AgHostInfo = { port: number; v: number; routes: AgRoute[]; denied?: AgDenied };

/** 上下文占比 -> 分档下限 (0 / 0.5 / 0.8 / 0.95); 没有占比返回 undefined。 */
export function agCtxBand(ctx: number | undefined): number | undefined {
  if (typeof ctx !== "number" || !Number.isFinite(ctx)) return undefined;
  let band = 0;
  for (const b of AG_CTX_BANDS) if (ctx >= b) band = b;
  return band;
}

// ---- 直连 (浏览器 <-> 探针 WS), 探针与 Web 各自实现, 这里只给类型 ----
export type AgHello = { v: number; host: string; pub: JsonWebKey; nonce: string; agent: "hx-aioa-agent" };
export type AgDirectChallenge = { t: "challenge"; nonce: string; host: string; pub: JsonWebKey };
export type AgDirectHello = { t: "hello"; device: string; sig: string; fg?: boolean };
// caps: 探针能做什么 (旧探针不带, 客户端当作都没有): git 写操作, 终端 (主机 AIOA_SHELL=1 才有)
// termAttach: 工作台终端走 term_frame (与终端页同一套会话, 断线接回); 没有的旧探针只认 hx term/*
// worktree: 探针认 worktree/* 与 session/create 的 worktree 参数 (worktree 模式)
// workflowEdit: 探针认 workflow/source, check, save, delete (网页里编辑工作流定义)
export type AgCaps = { git?: boolean; term?: boolean; termAttach?: boolean; worktree?: boolean; scripts?: boolean; pr?: boolean; issue?: boolean; workflow?: boolean; workflowEdit?: boolean; load?: boolean; preview?: boolean };
export type AgDirectReady = { t: "ready"; device: string; host: string; sessions: AgSessionInfo[]; instances: AgInstance[]; settings: AgSettings; caps?: AgCaps };
// code=auth_required: session/create 或 session/resume 时 Agent 要求先登录; methods 是 initialize 回的 authMethods 原样,
// instance 是要登录的实例, id 是触发它的 hx 请求 id; 选一个 methodId 调 hx agent/authenticate
export type AgAuthMethod = { id: string; name: string; description?: string | null; [k: string]: unknown };
export type AgDirectError = { t: "error"; code: string; msg: string; methods?: AgAuthMethod[]; instance?: string; sid?: string; id?: number };
export const AG_ERR_AUTH_REQUIRED = "auth_required";
export type AgAttach = { t: "attach"; sid: string; since?: number };
export type AgDetach = { t: "detach"; sid: string };
export type AgFg = { t: "fg"; on: boolean };
export type AgAcpOut = { t: "acp_out"; sid: string; m: unknown };
export type AgPerm = { t: "perm"; sid: string; rid: string; option: string | null; text?: string };
export type AgHx = { t: "hx"; id: number; m: AgHxMethod; p: unknown };
export type AgDirectClientFrame = AgDirectHello | AgAttach | AgDetach | AgFg | AgAcpOut | AgPerm | AgHx;
// pid: 只发给发起端, 探针给这条请求编的 id (断线重连后补帧里的回包用它, 发起端按它认回自己的请求)
export type AgAcp = { t: "acp"; sid: string; seq: number; m: unknown; pid?: string };
// reset: since 补帧太多 (或日志换过), 改发的最近窗口: 客户端清掉本地日志重建
export type AgWindow = { t: "window"; sid: string; from: number; to: number; more: boolean; reset?: boolean; items: { seq: number; m: unknown }[] };
// 附着时下发整份未决审批 (客户端整体替换); 之后的增减仍走 perm_req / perm_done
export type AgPermsFrame = { t: "perms"; sid: string; cards: AgCard[] };
export type AgPermReq = { t: "perm_req"; sid: string; rid: string; card: AgCard };
export type AgPermDone = { t: "perm_done"; sid: string; rid: string; by: "desktop" | "hub" | "agent"; option?: string };
export type AgSessionFrame = { t: "session"; info: AgSessionInfo };
// tot: 整段会话的累计 token (探针按每轮回包累加, 换 Agent / 重启后接着加), in 不含缓存读写
export type AgStats = { t: "stats"; sid: string; ctx?: [number, number]; tps?: number; est?: boolean; hit?: number; cost?: number; in?: number; out?: number; cr?: number; cw?: number; ms?: number; tot?: AgTokenTotals };
export type AgTokenTotals = { in: number; out: number; cr: number; cw: number };
export type AgHxRes = { t: "hx_res"; id: number; ok: true; r: unknown } | { t: "hx_res"; id: number; ok: false; err: string };
// 工作台终端: term/open 拿 tid, 输出经下行 term 帧 (base64), 结束发 term_exit
export type AgTermFrame = { t: "term"; tid: string; d: string };
export type AgTermExit = { t: "term_exit"; tid: string; reason: string };
// 排队消息 (#193): 存在探针, 附着时和每次改动都下发整个队列; blocks 是 ACP ContentBlock 原样 (含图片 / 资源)
export type AgQueueItem = { id: string; blocks: unknown[]; at: number };
export type AgQueueFrame = { t: "queue"; sid: string; items: AgQueueItem[] };
export type AgDirectServerFrame = AgDirectChallenge | AgDirectReady | AgDirectError | AgAcp | AgWindow | AgPermReq | AgPermDone | AgSessionFrame | AgStats | AgHxRes | AgTermFrame | AgTermExit | AgQueueFrame | AgPermsFrame;
// 运行时语义 (对齐 t3code AcpSessionRuntime):
// - 这一轮还在跑时又来 session/prompt: 探针放进排队, 回包 result[AG_PROMPT_QUEUED] = 排队条目 id (不进日志, 不结束任何一轮)
// - 停止后这么久 Agent 还没回 prompt: 探针在日志里补 {id, result:{stopReason:"cancelled"}} 并结束进程, err 写明原因
// - 探针重启时上次没回包的那一轮: 日志补 {method: AG_LOG_INTERRUPTED, params:{reason:"probe_restart"}} 与 cancelled 回包
// - 恢复 (resume / load) 都失败只能开新会话: 日志记 _hx/handoff {from, to, reason:"resume_failed"}, 下一条消息带之前的对话
export const AG_PROMPT_QUEUED = "hxQueued";
export const AG_CANCEL_TIMEOUT_MS = 15_000;
export const AG_LOG_INTERRUPTED = "_hx/interrupted";
export const AG_REASON_PROBE_RESTART = "probe_restart";
export const AG_REASON_RESUME_FAILED = "resume_failed";
export const AG_HX_METHODS = [
  "session/create",
  // 会话中途换 Agent: 同一会话起新 Agent, 下一条消息带上之前的对话 (交接)
  "session/switch",
  "session/close",
  "session/delete",
  "session/rename",
  "session/resume",
  "log/page",
  "instances/list",
  "instances/save",
  "instances/delete",
  "settings/get",
  "settings/set",
  "devices/list",
  "devices/remove",
  "git/status",
  "git/diff",
  "git/branches",
  "git/checkout",
  "git/commit",
  "git/push",
  "git/pull",
  "git/pr",
  // 改动面板范围补丁 (未提交 / 本分支), 建 PR 预填与已有 PR 状态
  "git/changes",
  "git/prinfo",
  "editor/open",
  "term/open",
  "term/write",
  "term/resize",
  "term/close",
  "fs/tree",
  "fs/read",
  // 文件模糊搜索的候选列表 (尊重 .gitignore), 工作区全文搜索 (rg, 退回 git grep)
  "fs/files",
  "fs/search",
  "tool/output",
  "dirs/recent",
  "dirs/list",
  "agent/authenticate",
  "agent/options",
  "usage/summary",
  // 输入框旁的额度标签: 只读 magpie /v1/magpie/quotas (没有 magpie 时 source 为 null)
  "usage/quotas",
  "agent/subthread",
  // 排队消息: 这一轮结束由探针依次发出; add 时会话已空闲则直接发 (回 sent: true)
  "queue/list",
  "queue/add",
  "queue/update",
  "queue/remove",
  "queue/move",
  // 每轮快照: list {sid, seq?} (带 seq 附回退会改的文件), revert {sid, seq} 把工作区还原到那一轮开始前
  "ckpt/list",
  "ckpt/revert",
  // 跨 CLI 编排 (#192): list {sid} -> AgOrchList (父会话, 派出的子会话与结果, 可派的 Agent)
  "orch/list",
] as const;
export type AgHxMethod = (typeof AG_HX_METHODS)[number];
// 跨 CLI 编排 (#192, 对齐 t3code delegate_task): 探针给主会话挂 MCP 工具 list_agents / spawn_agent / send_agent / wait_agent / cancel_agent,
// 子会话在同一目录用别的实例开, 不再挂编排工具; 没被 wait_agent 取走的结果在父会话空闲时作为一条消息交回 (prompt 块 _meta[AG_ORCH_META] = { children })
export const AG_ORCH_META = "hxOrch";
export type AgOrchParent = { sid: string; agent: string };
export type AgOrchStatus = "running" | "waiting_approval" | "done" | "error" | "cancelled";
export type AgOrchChild = { id: string; agent?: string; title?: string; status: AgOrchStatus; result?: string; err?: string };
export type AgOrchAgent = { id: string; name: string; kind: string; defaultModel?: string; models?: string[]; self?: boolean };
// self: 这个会话本身是子 Agent 时它的状态与结果 (子会话的只读条用)
export type AgOrchList = { parent?: AgOrchParent; self?: AgOrchChild; children: AgOrchChild[]; agents: AgOrchAgent[] };
export type AgGitFile = { path: string; x: string; y: string; add: number; del: number };
// git/status: upstream 与领先 / 落后数, remotes 远端个数 (新探针才带; 0 时推送 / 建 PR 不能点)
export type AgGitStatus = { branch?: string; upstream?: string; ahead?: number; behind?: number; remotes?: number; files: AgGitFile[] };
export type AgGitBranch = { name: string; current: boolean; remote: boolean; upstream?: string; at: number };
export type AgGitBranches = { current?: string; branches: AgGitBranch[] };
export type AgGitCommitResult = { sha: string; subject: string };
export type AgGitPushResult = { branch: string; upstream: string; log: string };
export type AgGitPrResult = { url: string; existing: boolean };
export type AgGitChanges = { diff: string; scope: "unstaged" | "branch"; base?: string; truncated?: boolean };
export type AgGitPr = { number: number; url: string; state: string; title: string; draft: boolean; base?: string };
export type AgGitPrInfo = { branch: string; base: string; commits: { sha: string; subject: string }[]; gh: boolean; pr: AgGitPr | null };
// ckpt/list: 每轮快照 (seq 为那一轮用户消息的日志序号); files 是回退会做的改动: A 恢复, D 删除, M 改回
export type AgCkpt = { seq: number; sha: string; at: number; goal: string };
export type AgCkptFile = { path: string; status: string; add: number; del: number; bin?: boolean };
export type AgCkptList = { git: boolean; items: AgCkpt[]; files?: AgCkptFile[] };
export type AgCkptRevert = { seq: number; files: AgCkptFile[] };
export type AgFsEntry = { name: string; dir: boolean; size: number };
// hx dirs/list { path? (绝对路径或 ~, 默认 ~) }: 一层子目录, 新会话选项目用
// hx usage/summary { period: today | week | month | all }: 本机 magpie 网关的用量汇总 (#183); source 为 null 时 err 写原因
export type AgUsageTokens = { calls: number; errors: number; input: number; output: number; cacheRead: number; cacheWrite: number; reasoning: number; cost: number };
export type AgUsageSummary = AgUsageTokens & {
  source: "magpie" | null;
  period: string;
  err?: string;
  since?: string;
  ttftMs?: number;
  bucket?: string;
  series: (AgUsageTokens & { label: string })[];
  agents: (AgUsageTokens & { id: string })[];
  models: (AgUsageTokens & { id: string; provider?: string; model?: string })[];
  sessions: number;
  retried?: number;
  canceled?: number;
  decodeTps?: number;
  upload?: { total: number; system: number; tools: number; images: number; down: number };
  accounts?: (AgUsageTokens & { id: string; provider?: string })[];
  providerKeys?: (AgUsageTokens & { id: string; provider?: string })[];
  recent?: (AgUsageTokens & { id: string; agent?: string; last?: string })[];
  quotas?: AgUsageQuota[];
};
// 一个订阅 / key 的额度: windows 各窗口已用百分比 (0-100) 与重置时间 (ISO)
export type AgUsageQuota = { provider: string; name: string; plan?: string; user?: string; windows: { name: string; display?: string; used: number; resetsAt?: string }[] };
// hx usage/quotas: source 为 null 时 err 写原因
export type AgUsageQuotas = { source: "magpie" | null; quotas: AgUsageQuota[]; err?: string };
// hx agent/subthread { sid, callId }: Claude Code 子智能体自己的记录 (派它的调用 id 对应), parts 与 HX-UI AgentPart 同形; 没找到时 found: false
export type AgSubThread = { found: boolean; agentType?: string; description?: string; model?: string; finished?: boolean; task?: string; parts?: unknown[] };
export type AgDirList = { path: string; home: string; parent?: string; dirs: string[]; git: boolean };
// hx agent/options { instance, refresh? }: 实例最近一次 session/new 公布的配置 (没记过就探一次), 字段与 ACP 回包同名
export type AgAgentOptions = { configOptions?: unknown[]; modes?: unknown; models?: unknown; at?: number };
// hx agent/authenticate: 在等登录的那个 Agent 进程上调 ACP authenticate, 成功后重试原来的 session/new (或恢复)
export type AgAuthenticateParams = { instance: string; methodId: string };
// 有等登录的会话: 返回重试后的 SessionInfo; 没有: 起临时进程登录后退出, 返回 { authenticated: true } (客户端再 session/create)
export type AgAuthenticateResult = AgSessionInfo | { authenticated: true };

// ---- 经 Hub (现有长连帧) ----
export type AgPairDevice = { id: string; name: string; pub: AgPublicJwk };
export type AgIndexFrame = { t: "ag_index"; sessions: AgIndexItem[] };
export type AgReqFrame = { t: "ag_req"; card: AgCard };
export type AgProbeUnreqFrame = { t: "ag_unreq"; sid: string; rid: string; by: AgProbeBy };
export type AgPairedFrame =
  | { t: "ag_paired"; pid: string; ok: true; device: AgDevice; pub: AgPublicJwk; routes: AgRoute[] }
  | { t: "ag_paired"; pid: string; ok: false; err: string };
export type AgPairFrame = { t: "ag_pair"; pid: string; device: AgPairDevice };
export type AgProbeAnswerFrame = { t: "ag_answer"; aid: string; sid: string; rid: string; option: string | null; text: string };
// Hub -> 探针: DO 休眠醒来内存索引为空, 请探针立刻重报 ag_index
export type AgReindexFrame = { t: "ag_reindex" };
// 探针 -> Hub: 对每个 ag_answer 的确认; by=hub 表示这次答复生效, 否则以 by 为准 (Hub 改正并回告答题端)
export type AgAckFrame = { t: "ag_ack"; aid: string; sid: string; rid: string; by: AgAckBy; option?: string | null };
// Hub -> 答题的客户端: 探针确认后回告; ok=false 表示答晚了, 实际由 by 答复 / 撤回, 这一端的选择没有生效
export type AgAnsweredFrame = { t: "ag_answered"; aid: string; host: string; sid: string; rid: string; ok: boolean; by: AgUnreqBy };
export type AgHostsFrame = { t: "ag_hosts"; hosts: AgHost[] };
export type AgUnreqFrame = { t: "ag_unreq"; host: string; sid: string; rid: string; by: AgUnreqBy };
export type AgAnswerFrame = { t: "ag_answer"; aid: string; host: string; sid: string; rid: string; option: string | null; text: string };
// 探针 / 客户端 -> Hub (Hub 再按连接角色分别认)
export type AgInFrame = AgIndexFrame | AgReqFrame | AgProbeUnreqFrame | AgPairedFrame | AgAnswerFrame | AgAckFrame;
export type AgOutFrame = AgPairFrame | AgProbeAnswerFrame | AgReindexFrame | AgHostsFrame | AgReqFrame | AgUnreqFrame | AgAnsweredFrame;
export type AgInboxResponse = { cards: AgCard[]; hosts: AgHost[] };
export type AgPairRequest = { subject: string; password: string; device: AgPairDevice };
export type AgPairResponse = { host: string; pub: AgPublicJwk; routes: AgRoute[]; device: AgDevice };
// POST PATH_PROBE_SCOPE (主账号): 给主机的 key 补 scope; key 不变 (scope 存在服务端), 探针被断开后自动重连生效, 所以 key 总是不给
export type ProbeScopeRequest = { add: "probe:agent"[] };
export type ProbeScopeResponse = { ok: true; key?: string };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= AG_MAX_ID;
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => (list as readonly unknown[]).includes(v);
// 展示用文本: 超长截断, 不整帧拒绝
const text = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");
const texts = (v: unknown, n: number, max: number): string[] => (Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, n).map((x: string) => x.slice(0, max)) : []);

/** 只留 P-256 公钥四项; 带私钥 d 或别的曲线一律拒。 */
export function parseAgJwk(v: unknown): AgPublicJwk | null {
  if (!isObj(v) || v.kty !== "EC" || v.crv !== "P-256" || "d" in v) return null;
  const ok = (s: unknown): s is string => typeof s === "string" && s.length > 0 && s.length <= MAX_JWK_PART && /^[A-Za-z0-9_-]+$/.test(s);
  return ok(v.x) && ok(v.y) ? { kty: "EC", crv: "P-256", x: v.x, y: v.y } : null;
}

export function parseAgRoutes(v: unknown): AgRoute[] | null {
  if (!Array.isArray(v) || v.length > AG_MAX_ROUTES) return null;
  const out: AgRoute[] = [];
  for (const r of v) {
    if (!isObj(r) || !oneOf(AG_ROUTE_KINDS, r.kind) || typeof r.url !== "string" || r.url.length > AG_MAX_URL || !/^https?:\/\/[^\s/]+/.test(r.url)) return null;
    out.push({ kind: r.kind, url: r.url });
  }
  return out;
}

/** host info 的 agent 声明; 带 denied (Hub 下发的 "key 缺 probe:agent") 时放行, port / v 缺省为 0, 路线清空。 */
export function parseAgHostInfo(v: unknown): AgHostInfo | null {
  if (isObj(v) && oneOf(AG_DENIED, v.denied)) {
    const port = isNum(v.port) && Number.isInteger(v.port) && v.port > 0 && v.port <= 65535 ? v.port : 0;
    return { port, v: isNum(v.v) ? v.v : 0, routes: [], denied: v.denied };
  }
  if (!isObj(v) || !isNum(v.port) || !Number.isInteger(v.port) || v.port <= 0 || v.port > 65535 || !isNum(v.v)) return null;
  const routes = v.routes === undefined ? [] : parseAgRoutes(v.routes);
  return routes ? { port: v.port, v: v.v, routes } : null;
}

export function parseAgCard(v: unknown): AgCard | null {
  if (!isObj(v) || !isId(v.rid) || !isId(v.sid) || !isNum(v.at) || !oneOf(AG_RISKS, v.risk) || !isObj(v.tool)) return null;
  if (!Array.isArray(v.options) || v.options.length > AG_MAX_OPTIONS) return null;
  const options: AgPermOption[] = [];
  for (const o of v.options) {
    if (!isObj(o) || !isId(o.optionId)) return null;
    options.push({ optionId: o.optionId, kind: text(o.kind, MAX_SHORT), name: text(o.name, AG_MAX_ID) });
  }
  const t = v.tool;
  const card: AgCard = {
    rid: v.rid,
    sid: v.sid,
    host: text(v.host, AG_MAX_ID),
    agent: text(v.agent, MAX_SHORT),
    title: text(v.title, AG_MAX_TITLE),
    cwd: text(v.cwd, AG_MAX_PATH),
    at: v.at,
    tool: { kind: text(t.kind, MAX_SHORT), title: text(t.title, AG_MAX_TITLE), content: text(t.content, AG_MAX_TOOL_CONTENT), locations: texts(t.locations, AG_MAX_LOCATIONS, AG_MAX_PATH) },
    goal: text(v.goal, AG_MAX_TEXT),
    last: text(v.last, AG_MAX_TEXT),
    risk: v.risk,
    why: texts(v.why, AG_MAX_WHY, AG_MAX_TITLE),
    changed: isNum(v.changed) && v.changed >= 0 ? Math.floor(v.changed) : 0,
    options,
  };
  if (typeof v.branch === "string" && v.branch) card.branch = v.branch.slice(0, AG_MAX_TITLE);
  if (v.quiet === true) card.quiet = true;
  return card;
}

function parseIndexItem(v: unknown): AgIndexItem | null {
  if (!isObj(v) || !isId(v.id) || !oneOf(AG_SESSION_STATES, v.state)) return null;
  const item: AgIndexItem = { id: v.id, agent: text(v.agent, MAX_SHORT), title: text(v.title, AG_MAX_TITLE), state: v.state, pending: isNum(v.pending) && v.pending >= 0 ? Math.floor(v.pending) : 0, updated: isNum(v.updated) ? v.updated : 0 };
  if (isNum(v.ctx) && v.ctx >= 0 && v.ctx <= 1) item.ctx = v.ctx;
  return item;
}

function parseDevice(v: unknown): AgDevice | null {
  if (!isObj(v) || !isId(v.id)) return null;
  const pub = parseAgJwk(v.pub);
  if (!pub) return null;
  const d: AgDevice = { id: v.id, name: text(v.name, MAX_SHORT), pub, added: isNum(v.added) ? v.added : 0 };
  if (isNum(v.last)) d.last = v.last;
  return d;
}

/** 配对时客户端报的设备: id, 名字, 公钥。 */
export function parseAgPairDevice(v: unknown): AgPairDevice | string {
  if (!isObj(v) || !isId(v.id)) return "device.id 无效";
  const pub = parseAgJwk(v.pub);
  if (!pub) return "device.pub 必须是 P-256 公钥 JWK";
  const name = text(v.name, MAX_SHORT).trim();
  return { id: v.id, name: name || v.id, pub };
}

const optionOf = (v: unknown): string | null | undefined => (v === null ? null : isId(v) ? v : undefined);

/** 探针或客户端发给 Hub 的 ag_* 帧; 不认识或不合法返回 null。 */
export function parseAgFrame(f: Record<string, unknown>): AgInFrame | null {
  switch (f.t) {
    case "ag_index": {
      if (!Array.isArray(f.sessions) || f.sessions.length > AG_MAX_SESSIONS) return null;
      const sessions = f.sessions.map(parseIndexItem);
      return sessions.every((s) => s) ? { t: "ag_index", sessions: sessions as AgIndexItem[] } : null;
    }
    case "ag_req": {
      const card = parseAgCard(f.card);
      return card ? { t: "ag_req", card } : null;
    }
    case "ag_unreq":
      return isId(f.sid) && isId(f.rid) && oneOf(AG_PROBE_BY, f.by) ? { t: "ag_unreq", sid: f.sid, rid: f.rid, by: f.by } : null;
    case "ag_paired": {
      if (!isId(f.pid)) return null;
      if (f.ok !== true) return { t: "ag_paired", pid: f.pid, ok: false, err: text(f.err, AG_MAX_TITLE) || "主机拒绝配对" };
      const device = parseDevice(f.device);
      const pub = parseAgJwk(f.pub);
      const routes = parseAgRoutes(f.routes ?? []);
      return device && pub && routes ? { t: "ag_paired", pid: f.pid, ok: true, device, pub, routes } : null;
    }
    case "ag_ack": {
      if (!isId(f.aid) || !isId(f.sid) || !isId(f.rid) || !oneOf(AG_ACK_BY, f.by)) return null;
      const out: AgAckFrame = { t: "ag_ack", aid: f.aid, sid: f.sid, rid: f.rid, by: f.by };
      const option = optionOf(f.option);
      if (option !== undefined) out.option = option;
      return out;
    }
    case "ag_answer": {
      const option = optionOf(f.option);
      if (!isId(f.aid) || !isId(f.host) || !isId(f.sid) || !isId(f.rid) || option === undefined) return null;
      if (f.text !== undefined && (typeof f.text !== "string" || f.text.length > AG_MAX_ANSWER_TEXT)) return null;
      return { t: "ag_answer", aid: f.aid, host: f.host, sid: f.sid, rid: f.rid, option, text: typeof f.text === "string" ? f.text : "" };
    }
    default:
      return null;
  }
}
