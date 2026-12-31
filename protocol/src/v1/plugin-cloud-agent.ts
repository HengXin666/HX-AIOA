import type { AvatarShown } from "./avatar";
import { ipRefusedText } from "./agent-adapters";
import { API_V1, MAX_ID_LENGTH } from "./constants";
import type { CtxOpQuota, CtxOpReason } from "./ctx-stream";
import type { CloudAsk, CloudToolMore } from "./cloud-agent-tool";
import { cloudMediaIsImage, cloudMediaLink, cloudMediaName, cloudMediaProxyUrl, type CloudMediaAt } from "./plugin-cloud-agent-media";

// 云 Agent 网关 (服务端插件): 把多台云 Agent 服务的开放接口收敛成一套通用协议。
// 一台网关 = 名字 + 服务地址 + 访问令牌 (只存服务端); 上层不感知具体厂商与平台。
export const CLOUD_AGENT_PLUGIN = "hengxin666.cloud-agent";
export const CLOUD_AGENT_CODE = "cloud_agent";
export const CLOUD_AGENT_MAX_GATEWAYS = 20;
export const CLOUD_AGENT_TIMEOUT_MS = 20_000;
// 新开对话 (新桥接 / 自动接入 / 重置) 时上游要先建会话再收第一条, 比在已有对话里发慢得多; 这两次调用按它等 (502 排查片)
export const CLOUD_AGENT_NEW_TALK_TIMEOUT_MS = 60_000;
/** 调云端超时的报错: 哪个接口, 等了几秒; 网关可能已经收下, 调用方先看对话再决定要不要重来。 */
export const cloudTimeoutText = (method: string, path: string, ms: number): string => `云端 ${method} ${path.split("?")[0]} ${Math.round(ms / 1000)} 秒没回 (超时), 网关可能已经收下`;
export const CLOUD_AGENT_HEALTH_MS = 5_000;
export const CLOUD_AGENT_MESSAGE_LIMIT = 50;
export const CLOUD_AGENT_MAX_MESSAGE_LIMIT = 200;
export const CLOUD_AGENT_MAX_TEXT = 32_000;
// 调用方轮询回复的建议间隔: 回复不在 Hub 里等, 由调用方按 messageId 来取
export const CLOUD_AGENT_POLL_MS = 3_000;
// 经 Hub 发出的消息有了回调 (#1169): 网关回调一到推给这个接入的主人, 页面不再每 3 秒按 messageId 取; 只新增帧, 老端不认就忽略
export const CA_REPLY_FRAME = "ca_reply";
export type CaReplyFrame = { t: typeof CA_REPLY_FRAME; gateway: string; messageId: string; status: string };
const NAME_MAX = 40;
const LABEL_MAX = 80;
const LIST_MAX = 256;
const TOKEN_MAX = 2048;

export const PATH_CLOUD_AGENT = `${API_V1}/cloud-agent`;
export const PATH_CLOUD_AGENT_GATEWAYS = `${PATH_CLOUD_AGENT}/gateways`;
export const PATH_CLOUD_AGENT_GATEWAY = `${PATH_CLOUD_AGENT_GATEWAYS}/{id}`;
export const PATH_CLOUD_AGENT_HEALTH = `${PATH_CLOUD_AGENT_GATEWAY}/health`;
export const PATH_CLOUD_AGENT_WORKSPACE = `${PATH_CLOUD_AGENT_GATEWAY}/workspace`;
export const PATH_CLOUD_AGENT_QUOTA = `${PATH_CLOUD_AGENT_GATEWAY}/quota`;
export const PATH_CLOUD_AGENT_AGENTS = `${PATH_CLOUD_AGENT_GATEWAY}/agents`;
export const PATH_CLOUD_AGENT_AGENT = `${PATH_CLOUD_AGENT_AGENTS}/{agentId}`;
export const PATH_CLOUD_AGENT_MESSAGES = `${PATH_CLOUD_AGENT_AGENT}/messages`;
export const PATH_CLOUD_AGENT_REPLY = `${PATH_CLOUD_AGENT_AGENT}/reply`;
// 后台提醒 (Webhook): 开关与公开回调地址; 回调只收这一种事件
export const PATH_CLOUD_AGENT_NOTIFY = `${PATH_CLOUD_AGENT_GATEWAY}/notify`;
export const PATH_CLOUD_AGENT_HOOK = `${PATH_CLOUD_AGENT}/hook/{id}`;
export const CLOUD_AGENT_HOOK_EVENT = "message.completed";
// 网关运行事件 (#1055): run.started 上游第一个片段到 (真正送达), run.failed 收下后转上游失败; 注册时一起订, 旧网关回 400 invalid_events 就退回只订完成事件
export const CLOUD_AGENT_RUN_STARTED = "run.started";
export const CLOUD_AGENT_RUN_FAILED = "run.failed";
export const CLOUD_AGENT_RUN_EVENTS = [CLOUD_AGENT_RUN_STARTED, CLOUD_AGENT_RUN_FAILED] as const;
export const CLOUD_AGENT_HOOK_EVENTS = [CLOUD_AGENT_HOOK_EVENT, ...CLOUD_AGENT_RUN_EVENTS] as const;
export const CLOUD_AGENT_INVALID_EVENTS = "invalid_events";
// #1882: hxoad 已在盯的回合, 网关首条之后的非 final 回调由 Worker 转给盯它的 hxoad 叫醒取一轮, 不进主 DO。
// 内部头: Worker 进 Hub 时带 "1" 是在问, Hub 回包带 CloudAgentHookVps (JSON) 是告知; 外部带来的在 Worker 入口剥掉, 回给网关前也剥掉
export const CLOUD_AGENT_HOOK_VPS_HEADER = "X-Aioa-Hook-Vps";
// hxoad 收叫醒的公开路径: 按 watch 找盯梢, 用盯梢里的回调密钥验网关签名, 2xx 才算接了
export const HXOAD_WATCH_NUDGE_PATH = "/v1/aioa/watch/nudge";
// Worker 等 hxoad 的上限: 过了照原路进 Hub
export const HXOAD_WATCH_NUDGE_MS = 2_000;
// replyTo: 网关回调体里的那个; watch: hxoad 盯梢 id (网关:转发消息 id); base: 接手那台 hxoad 的地址; until: CF 兜底取一次的时刻 (unix ms), 过了 Worker 不再转
export type CloudAgentHookVps = { replyTo: string; watch: string; base: string; until: number };
export type CloudRunFailReason = "upstream_unreachable" | "quota_limit" | "auth" | "other";
// 回合卡与派活状态的那一行 (run.started 写到回合卡的实时动态)
export const CLOUD_AGENT_RUN_STARTED_LIVE = "上游已开始";
const RUN_FAIL_OP: Record<CloudRunFailReason, CtxOpReason> = { upstream_unreachable: "network", quota_limit: "no_quota", auth: "auth", other: "send_fail" };
const RUN_FAIL_TEXT: Record<CloudRunFailReason, string> = { upstream_unreachable: "上游连不上", quota_limit: "上游额度用完", auth: "上游鉴权失败", other: "上游出错" };
const RUN_FAIL_ERR_MAX = 200;
/** 网关给的原因归一: 不认识的当 other。 */
export const cloudRunFailReasonOf = (v: unknown): CloudRunFailReason => (typeof v === "string" && v in RUN_FAIL_OP ? (v as CloudRunFailReason) : "other");
// 网关把出口 IP 被拒也报成 upstream_unreachable; 原话像哪个产品的 IP 被拦 (适配器 ipRefused, #1167) 或带 403 时算 IP 被拦
/** 切点 cloud-agent.run.fail 的 core (#1055): 网关原因映成派活状态的 reason, 回合卡写 "上游连不上: 原话"。 */
export function cloudRunFailOf(x: { reason: CloudRunFailReason; error: string }): { reason: CtxOpReason; text: string } {
  const said = x.error.replace(/\s+/g, " ").trim().slice(0, RUN_FAIL_ERR_MAX);
  const reason = x.reason === "upstream_unreachable" && ipRefusedText(said) ? "ip" : RUN_FAIL_OP[x.reason];
  return { reason, text: said ? `${RUN_FAIL_TEXT[x.reason]}: ${said}` : RUN_FAIL_TEXT[x.reason] };
}
/** run.failed 的 quota 归一: used / total 是数, resetAt 是毫秒或 null (秒与能 Date.parse 的字符串也认); 都没有给 undefined。 */
export function cloudRunQuotaOf(v: unknown): CtxOpQuota | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const o = v as Record<string, unknown>;
  const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : undefined);
  const r = o.resetAt;
  const at = typeof r === "string" ? Date.parse(r) : num(r);
  const resetAt = at === undefined || !Number.isFinite(at) ? undefined : at < 1e12 ? at * 1000 : at;
  const q: CtxOpQuota = { ...(num(o.used) !== undefined ? { used: num(o.used) } : {}), ...(num(o.total) !== undefined ? { total: num(o.total) } : {}), ...(resetAt !== undefined ? { resetAt } : {}) };
  return Object.keys(q).length ? q : undefined;
}
// 一次投递处理中超过这么久就当上次处理被掐断 (网关 10 秒超时断开连接), 重试接过来; 网关首次重试在 60 秒后
export const CLOUD_AGENT_HOOK_STALE_MS = 50_000;
/** 网关快照的动态这么久没更新就当残留, 不算忙 (#2256): 远长于桥接回合 31 分钟时限, 真在做的会刷新 lastActivityAt */
export const CLOUD_AGENT_ACTIVITY_STALE_MS = 2 * 3_600_000;
// 盯回复 (旧接口): ?watch=1 只保留兼容, 服务端不再排插件闹钟; 新流程由云端的 Webhook 回调驱动
export const PATH_CLOUD_AGENT_WATCHES = `${API_V1}/cloud-agent/watches`;
export const PATH_CLOUD_AGENT_WATCH = `${PATH_CLOUD_AGENT_WATCHES}/{watchId}`;
export const QUERY_CLOUD_AGENT_WATCH = "watch";
// 客户端直连 (#187): 远端地址与访问令牌只给接入所属的账号 (#200), 页面开着时客户端自己连远端事件流, 不经 Hub
export const PATH_CLOUD_AGENT_DIRECT = `${PATH_CLOUD_AGENT_GATEWAY}/direct`;
// 远端事件流 (SSE, Bearer 令牌), 相对 <base>
export const CLOUD_AGENT_EVENTS = "/api/v1/events";
export const PATH_CLOUD_AGENT_GROUPS = `${PATH_CLOUD_AGENT_GATEWAY}/groups`;
export const PATH_CLOUD_AGENT_GROUP = `${PATH_CLOUD_AGENT_GROUPS}/{groupId}`;
export const PATH_CLOUD_AGENT_PROJECTS = `${PATH_CLOUD_AGENT_GATEWAY}/accounts/{accountId}/projects`;
export const PATH_CLOUD_AGENT_PROJECT_MESSAGES = `${PATH_CLOUD_AGENT_PROJECTS}/{projectId}/messages`;
// 往前翻一页: 带上一页给的 nextBefore (上游不透明游标); 旧云端不给 hasMore, 客户端只显示最新一页
export const QUERY_CLOUD_AGENT_BEFORE = "before";
// 原始记录 (#2120 三): 带 raw=1 时回包多 raw, 是上游 messages 原样 (与 messages 同序), 只去掉密钥类键; 不带时回包不变
export const QUERY_CLOUD_AGENT_RAW = "raw";
// 云 Agent 页路径第 4 段: #/plugins/<插件>/<接入>/<账号>/<会话>/raw 打开原始记录抽屉
export const CLOUD_AGENT_RAW_SEGMENT = "raw";
const RAW_HIDDEN_KEY = /secret|token|signature|password|api_?key|authorization|cookie/i;
export const CLOUD_RAW_HIDDEN = "[已隐藏]";
/** 原始记录里去掉键名像密钥的值 (递归); 别的字段原样 (切点 cloud-agent.messages.raw 的 core) */
export function cloudRawScrub(v: unknown, depth = 0): unknown {
  if (depth > 32 || v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map((x) => cloudRawScrub(x, depth + 1));
  return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, RAW_HIDDEN_KEY.test(k) && x !== null && x !== "" ? CLOUD_RAW_HIDDEN : cloudRawScrub(x, depth + 1)]));
}
export const isCloudAgentCursor = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{1,512}$/.test(v);
// 停止一个会话正在跑的回复; 云端还没有这个接口 (404) 时回 { ok: false, unsupported: true }, 客户端只停本地等待
export const PATH_CLOUD_AGENT_STOP = `${PATH_CLOUD_AGENT_PROJECTS}/{projectId}/stop`;
export type CloudAgentStopped = { ok: boolean; unsupported?: boolean };

// 一条接入; health 只在探测过 (?health=1 或 /health) 时出现, error 是没连上的原因
export type CloudAgentGateway = {
  id: string;
  name: string;
  base: string;
  at: number;
  health?: { version?: string };
  error?: string;
  notify?: CloudAgentNotify;
};
export type CloudAgentGatewayInput = { name: string; base: string; token: string };

// 后台提醒的开关状态: id 是云端 webhook 的 id, lastStatus 是最近一次事件的 status
export type CloudAgentNotify = {
  enabled: boolean;
  id?: string;
  // 订上了 run.started / run.failed (#1055); false 是网关不支持 (只订完成事件), 没有是还没确认
  runEvents?: boolean;
  lastDeliveryAt?: number;
  lastStatus?: string;
};

// platform: 网关给的平台 (如 hark), 原样透传, 没给就没有 (#906)
export type CloudAgentAccount = { id: string; name: string; handle: string; status: string; platform?: string; localLocked?: boolean };
// 分组是树 (#906): parentId 空为一级; order 是同级排序 (小的在前); Agent 只挂叶子分组
export type CloudAgentGroup = { id: string; name: string; collapsed?: boolean; parentId?: string; order?: number; localLocked?: boolean; localUsage?: boolean };
// 一级分组按使用归属分三类, id 固定, 迁移与调度都按它找
export const CLOUD_AGENT_ROOT_GROUPS = [
  { id: "g_root_aioa", name: "AIOA使用中" },
  { id: "g_root_local", name: "本地使用中" },
  { id: "g_root_idle", name: "未使用" },
] as const;
export const CLOUD_AGENT_GROUP_DEPTH_MAX = 3;
// BotArk 锁定叶子名 (本地使用中/<平台>/本地锁定) 与桌面本机正在使用的分组标记 localUsage
export const CLOUD_AGENT_LOCAL_LOCK_LEAF = "本地锁定";
export type CloudAgent = {
  id: string;
  name: string;
  groupId: string;
  accountId: string;
  localLocked?: boolean;
  sessionId?: string;
  sessionTitle?: string;
  status?: string;
  pinned?: boolean;
  lastActivityAt?: number;
  // 云端侧栏的实时动态 (如 "正在搜索"), 空闲时没有
  activity?: string;
  // 云端给这一项选的头像形状与颜色 (原样引用, 客户端认不出就按 id 生成)
  avatarShape?: string;
  avatarColor?: string;
  // 服务端经 avatar.resolve 算好的账号头像 (#2123, holder acct:<网关>/<accountId>), 新版两端只画它
  face?: AvatarShown;
};

// status 是云端给的实时状态 (working 工作中 / unread 有未读 ...), 没有就是空闲
// aliasOf (#2403, BotArk v1.13.30): Loai loai_new_* 别名那一行指向的真实会话
export type CloudAgentProject = { id: string; kind: string; title: string; favorite?: boolean; activityAt?: number; status?: string; aliasOf?: string };

export type CloudAgentWorkspace = {
  groups: CloudAgentGroup[];
  agents: CloudAgent[];
  accounts: CloudAgentAccount[];
  localLocks?: string[];
  updatedAt?: number;
  /** 远端分组树版本 (BotArk groupsRev, #975); 老版本没有 */
  rev?: number;
};

// 消息先归一成块, 客户端按块渲染; html 只在有工具调用 / 状态 / 错误时提供
export type CloudMessageBlock =
  | { type: "markdown"; text: string }
  | ({ type: "tool"; name: string; status: "running" | "done" | "error"; summary?: string } & CloudToolMore)
  | { type: "status"; state: string; text?: string }
  | { type: "error"; text: string };

// 消息里的图片与文件: url 是别处能直接打开的 http(s) 地址 (含签名地址), 或以 "/" 开头的 Hub 代理地址 (Hark 内部引用 /
// 相对路径 / 同 base 的上游地址, 要带 AIOA 凭据取; 云端没有这个附件时代理回 404); 不知道账号时不给 url
export type CloudMedia = { kind: "image" | "file"; name?: string; url?: string; mime?: string; size?: number };
export const CLOUD_AGENT_MAX_MEDIA = 20;

/** 一页会话消息; hasMore / nextBefore 只在上游支持往前翻时有。 */
export type CloudMessagePage = { messages: CloudMessage[]; hasMore?: boolean; nextBefore?: string | null; raw?: unknown[] };

/** 上游一页的翻页字段: 没有 hasMore (旧云端) 就什么都不给, 游标不合法当没有更早的。 */
export function cloudPageOf(body: Record<string, unknown>): Omit<CloudMessagePage, "messages"> {
  if (typeof body.hasMore !== "boolean") return {};
  const next = isCloudAgentCursor(body.nextBefore) ? body.nextBefore : null;
  return { hasMore: body.hasMore && next !== null, nextBefore: next };
}

export type CloudMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  blocks: CloudMessageBlock[];
  createdAt: number;
  html?: string;
  media?: CloudMedia[];
  asks?: CloudAsk[];
};

/** 上游的 media (kind/path/name/mimeType) 或 artifacts (name/path/downloadUrl/signedUrl/mimeType/sizeBytes) -> CloudMedia; 没有返回 undefined。
 * where 给了接入与账号时, 内部引用 / 相对路径 / 同 base 的地址改写成 Hub 代理地址; 签名直链原样用。 */
export function parseCloudMedia(v: unknown, where?: CloudMediaAt): CloudMedia[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: CloudMedia[] = [];
  for (const m of v.filter(isObj).slice(0, CLOUD_AGENT_MAX_MEDIA)) {
    const refs = [m.signedUrl, m.url, m.downloadUrl, m.download_url, m.path].map(text);
    const links = refs.map((u) => cloudMediaLink(u, where));
    const direct = links.find((l) => l && "url" in l) as { url: string } | undefined;
    const proxy = links.find((l) => l && "proxy" in l) as { proxy: string } | undefined;
    const url = direct?.url ?? (proxy && where?.accountId ? cloudMediaProxyUrl(where.gateway, where.accountId, proxy.proxy) : undefined);
    const mime = text(m.mime) || text(m.mimeType);
    // 名字优先取 Hark 路径 (path) 里的, 签名 / 下载地址的末段常是 download 之类
    const name = cloudMediaName([text(m.name), text(m.filename)], [refs[4]!, ...refs.slice(0, 4)]);
    const size = typeof m.size === "number" ? m.size : typeof m.sizeBytes === "number" ? m.sizeBytes : undefined;
    const kind = cloudMediaIsImage(m.kind, mime, [name, ...refs]) ? "image" : "file";
    if (!url && !name) continue;
    out.push({ kind, ...(name ? { name: name.slice(0, LABEL_MAX * 2) } : {}), ...(url ? { url } : {}), ...(mime ? { mime } : {}), ...(size !== undefined && size >= 0 ? { size } : {}) });
  }
  return out.length ? out : undefined;
}

export type CloudQuotaMeter = {
  id: string;
  label: string;
  used: number;
  limit: number;
  unit: "token" | "count" | "percent";
  percent?: number;
  resetAt?: number;
};
export type CloudQuotaAccount = { accountId: string; name?: string; meters: CloudQuotaMeter[]; error?: string };
export type CloudQuotaReport = { accounts: CloudQuotaAccount[]; totals: CloudQuotaMeter[] };

// 发送只等远端受理; 回复由调用方拿 messageId (与 accountId / projectId) 轮询 reply 接口
export type CloudAgentSent = { accepted: true; agentId: string; messageId?: string; accountId?: string; projectId?: string };
// pending: 还没找到这条消息对应的回复, 或回复还在生成 (有进行中的工具 / 状态块)
export type CloudAgentReply = { messageId: string; pending: boolean; reply?: CloudMessage };
// 退避间隔 (秒) 与最长盯多久; 同时最多盯几条
export const CLOUD_AGENT_WATCH_STEPS_S = [10, 20, 30, 60] as const;
export const CLOUD_AGENT_WATCH_MAX_MS = 30 * 60_000;
export const CLOUD_AGENT_MAX_WATCHES = 20;
export type CloudAgentWatch = {
  id: string;
  gateway: string;
  agentId: string;
  agentName?: string;
  messageId: string;
  accountId?: string;
  projectId?: string;
  // 发出的话的前 80 字, 提醒里用
  text: string;
  at: number;
  next: number;
};
export type CloudAgentSentWatched = CloudAgentSent & { watch?: string };
export type CloudAgentDirect = { base: string; events: string; token: string };

// 远端事件流里客户端用到的几种: 逐字 (delta, text 是到目前为止的全文; done 为这条回复的最后一帧, 别处发起的回复没有 message 事件, 靠它落定), 一条消息落定 (message, 带正文可先并进列表, 再节流重取),
// 输入中 (typing), 快照里各项的动态 (activity), 单个账号的忙闲 (busy, 来自上游 activity 与 status 事件); 其余忽略。
// agentId 是上游 botId, 新版上游的事件可能不带 (只有 accountId), 这时为 ""; projectId 是会话 (上游 projectId / conversationId / sessionId)
export type CloudAgentStreamEvent =
  | { type: "delta"; agentId: string; messageId: string; text: string; accountId?: string; projectId?: string; tools?: CloudLiveTool[]; media?: CloudMedia[]; done?: true }
  | { type: "message"; agentId: string; messageId: string; accountId?: string; projectId?: string; role?: "user" | "assistant"; text?: string; tools?: CloudLiveTool[]; media?: CloudMedia[]; createdAt?: number }
  | { type: "typing"; agentId: string; active: boolean; accountId?: string; projectId?: string }
  // 云端快照里每一项的实时动态: 正在工作, 动态文字, 当前会话 (侧栏 "正在工作中" 用)
  | { type: "activity"; agentId: string; items: CloudLiveActivity[] }
  | { type: "busy"; accountId: string; projectId?: string; busy: boolean; text?: string };
// 逐字时附带的工具过程 (正在跑 / 完成 / 出错)
export type CloudLiveTool = { id: string; name: string; status: "running" | "done" | "error"; summary?: string };
export type CloudLiveActivity = { agentId: string; accountId?: string; busy: boolean; text?: string; sessionId?: string; sessionTitle?: string };
const TOOL_STATE: Record<string, CloudLiveTool["status"]> = { running: "running", completed: "done", errored: "error" };
function liveTools(v: unknown): CloudLiveTool[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = v.filter(isObj).map((t) => ({ id: text(t.id), name: text(t.name) || "tool", status: TOOL_STATE[text(t.status)] ?? "running", ...(text(t.summary) ? { summary: text(t.summary).slice(0, LABEL_MAX * 3) } : {}) }));
  return out.length ? out : undefined;
}
function liveActivity(snapshot: unknown): CloudLiveActivity[] {
  if (!isObj(snapshot) || !Array.isArray(snapshot.bots)) return [];
  return snapshot.bots.filter(isObj).map((b) => ({
    agentId: text(b.id),
    ...(text(b.activeAccountId) ? { accountId: text(b.activeAccountId) } : {}),
    busy: b.activityBusy === true,
    ...(text(b.activityText) ? { text: text(b.activityText) } : {}),
    ...(text(b.activeSessionId) ? { sessionId: text(b.activeSessionId) } : {}),
    ...(text(b.activeSessionTitle) ? { sessionTitle: text(b.activeSessionTitle) } : {}),
  })).filter((a) => a.agentId);
}

/** 解析远端 SSE 的一条 data; 不认识的返回 null。where 给了附件才改写成代理地址。 */
export function parseCloudAgentStreamEvent(data: string, where?: CloudMediaAt): CloudAgentStreamEvent | null {
  let e: unknown;
  try {
    e = JSON.parse(data);
  } catch {
    return null;
  }
  if (!isObj(e)) return null;
  if (e.type === "snapshot") return { type: "activity", agentId: "", items: liveActivity(e.snapshot) };
  const msg = isObj(e.message) ? e.message : {};
  const agentId = text(e.botId) || text(msg.botId);
  const accountId = text(e.accountId) || text(msg.accountId);
  const projectId = text(e.projectId) || text(e.conversationId) || text(e.sessionId) || text(msg.projectId) || text(msg.conversationId) || text(msg.sessionId);
  const proj = projectId ? { projectId } : {};
  if (e.type === "activity" || e.type === "status") {
    if (!accountId) return null;
    const busy = e.type === "status" ? e.status === "busy" : e.busy === true;
    const what = text(e.text) || (e.type === "status" ? text(e.detail) : "");
    return { type: "busy", accountId, ...proj, busy, ...(busy && what ? { text: what } : {}) };
  }
  if (!agentId && !accountId) return null;
  const acc = accountId ? { accountId } : {};
  if (where && accountId) where = { ...where, accountId };
  if (e.type === "message_delta") {
    const tools = liveTools(e.tools);
    const media = parseCloudMedia(e.media, where);
    const done = e.done === true ? { done: true as const } : {};
    return text(e.messageId) ? { type: "delta", agentId, messageId: text(e.messageId), text: typeof e.text === "string" ? e.text : "", ...acc, ...proj, ...(tools ? { tools } : {}), ...(media ? { media } : {}), ...done } : null;
  }
  if (e.type === "message") {
    const role = msg.role === "user" ? "user" : msg.role === "assistant" || msg.role === "bot" ? "assistant" : undefined;
    const tools = liveTools(msg.tools);
    const media = parseCloudMedia(msg.media, where);
    const at = typeof msg.createdAt === "number" ? { createdAt: msg.createdAt } : {};
    const body = typeof msg.text === "string" ? { text: msg.text } : {};
    return { type: "message", agentId, messageId: text(msg.id), ...acc, ...proj, ...(role ? { role } : {}), ...body, ...(tools ? { tools } : {}), ...(media ? { media } : {}), ...at };
  }
  if (e.type === "typing") return { type: "typing", agentId, active: e.isTyping === true, ...acc, ...proj };
  return null;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const NEED_OBJ = "需要 JSON 对象";
const BAD_NAME = `name 为 1 到 ${NAME_MAX} 字`;
const BAD_LABEL = `name 为 1 到 ${LABEL_MAX} 字`;

export const isCloudAgentId = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9]{8,32}$/.test(v);
// 远端的 Agent / 分组 / 账号 / 项目 / 消息 id 要拼进路径或查询, 只收这些字符
export const CLOUD_AGENT_REF = /^[A-Za-z0-9._:-]{1,128}$/;
export const isCloudAgentRef = (v: unknown): v is string => typeof v === "string" && CLOUD_AGENT_REF.test(v);

/** 网关地址只收 https, 本机调试允许 http://localhost 与 http://127.0.0.1; 不带账号 / 参数 / 锚点, 保留路径前缀。 */
export function parseCloudAgentGateway(raw: unknown): CloudAgentGatewayInput | string {
  if (!isObj(raw)) return NEED_OBJ;
  const name = text(raw.name);
  const base = text(raw.base);
  const token = text(raw.token);
  if (!name || name.length > NAME_MAX) return BAD_NAME;
  if (!token || token.length > TOKEN_MAX) return `token 不能为空且不超过 ${TOKEN_MAX} 字`;
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    return "base 不是合法地址";
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) return "base 必须是 https (本机调试可用 http://localhost 或 http://127.0.0.1)";
  if (url.username || url.password || url.search || url.hash) return "base 不能带账号, 参数或锚点";
  return { name, base: url.origin + url.pathname.replace(/\/+$/, ""), token };
}

export function parseCloudAgentNotify(raw: unknown): { enabled: boolean } | string {
  if (!isObj(raw)) return NEED_OBJ;
  if (typeof raw.enabled !== "boolean") return "enabled 必须是布尔值";
  return { enabled: raw.enabled };
}

export function parseCloudAgentRename(raw: unknown): { name: string } | string {
  if (!isObj(raw)) return NEED_OBJ;
  const name = text(raw.name);
  if (!name || name.length > NAME_MAX) return BAD_NAME;
  return { name };
}

/** 发消息: text 必填; projectId 可选, 指定发到哪个会话。 */
export function parseCloudAgentText(raw: unknown): { text: string; projectId?: string } | string {
  if (!isObj(raw)) return NEED_OBJ;
  const value = typeof raw.text === "string" ? raw.text : "";
  if (!value.trim()) return "text 不能为空";
  if (value.length > CLOUD_AGENT_MAX_TEXT) return `text 不能超过 ${CLOUD_AGENT_MAX_TEXT} 字`;
  if (raw.projectId === undefined) return { text: value };
  if (!isCloudAgentRef(raw.projectId)) return "projectId 不合法";
  return { text: value, projectId: raw.projectId };
}

export type CloudAgentAgentPatch = { name?: string; groupId?: string; pinned?: boolean };
export type CloudAgentGroupPatch = { groups?: CloudAgentGroup[]; agents?: Array<{ id: string } & CloudAgentAgentPatch> };

/** 单个 Agent 的改动; 批量与单个共用同一套上限。 */
function agentPatch(raw: Record<string, unknown>): CloudAgentAgentPatch | string {
  const out: CloudAgentAgentPatch = {};
  if (raw.name !== undefined) {
    const name = text(raw.name);
    if (!name || name.length > LABEL_MAX) return BAD_LABEL;
    out.name = name;
  }
  if (raw.groupId !== undefined) {
    if (!isCloudAgentRef(text(raw.groupId))) return "groupId 不合法";
    out.groupId = text(raw.groupId);
  }
  if (raw.pinned !== undefined) {
    if (typeof raw.pinned !== "boolean") return "pinned 必须是布尔值";
    out.pinned = raw.pinned;
  }
  return out;
}

export function parseCloudAgentWorkspacePatch(raw: unknown): CloudAgentGroupPatch | string {
  if (!isObj(raw)) return NEED_OBJ;
  const { groups, agents } = raw;
  if (groups !== undefined && (!Array.isArray(groups) || groups.length > LIST_MAX)) return `groups 是数组且最多 ${LIST_MAX} 项`;
  if (agents !== undefined && (!Array.isArray(agents) || agents.length > LIST_MAX)) return `agents 是数组且最多 ${LIST_MAX} 项`;
  const out: CloudAgentGroupPatch = {};
  if (Array.isArray(groups)) {
    out.groups = groups.map((g) => (isObj(g) ? { id: text(g.id), name: text(g.name), ...(typeof g.collapsed === "boolean" ? { collapsed: g.collapsed } : {}), ...(g.parentId !== undefined && g.parentId !== null ? { parentId: text(g.parentId) } : {}), ...(isOrder(g.order) ? { order: g.order } : {}) } : { id: "", name: "" }));
    if (!out.groups.length) return "至少保留一个分组";
    if (out.groups.some((g) => !g.id || g.id.length > MAX_ID_LENGTH || !g.name || g.name.length > LABEL_MAX)) return "groups 里的 id / name 不合法";
    if (out.groups.some((g) => g.parentId !== undefined && !isCloudAgentRef(g.parentId))) return "groups 里的 parentId 不合法";
  }
  if (Array.isArray(agents)) {
    const list: NonNullable<CloudAgentGroupPatch["agents"]> = [];
    for (const a of agents) {
      if (!isObj(a) || !isCloudAgentRef(text(a.id))) return "agents 里的 id 不合法";
      const p = agentPatch(a);
      if (typeof p === "string") return `agents: ${p}`;
      list.push({ id: text(a.id), ...p });
    }
    out.agents = list;
  }
  if (!out.groups && !out.agents) return "groups 与 agents 至少要有一项";
  return out;
}

// parentId: 移到哪个分组下, null 移到一级; order: 同级排序
export type CloudAgentGroupChange = { name?: string; collapsed?: boolean; parentId?: string | null; order?: number };
const isOrder = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && Math.abs(v) <= 1_000_000;
/** 单个分组: 改名, 折叠 (跨设备同步), 移动 (parentId) 与排序 (order) 至少一项; 新建分组时调用方自己要求 name。 */
export function parseCloudAgentGroup(raw: unknown): CloudAgentGroupChange | string {
  if (!isObj(raw)) return NEED_OBJ;
  const out: CloudAgentGroupChange = {};
  if (raw.parentId !== undefined) {
    if (raw.parentId !== null && !isCloudAgentRef(raw.parentId)) return "parentId 不合法";
    out.parentId = raw.parentId;
  }
  if (raw.order !== undefined) {
    if (!isOrder(raw.order)) return "order 必须是整数";
    out.order = raw.order;
  }
  if (raw.name !== undefined) {
    const name = text(raw.name);
    if (!name || name.length > LABEL_MAX) return BAD_LABEL;
    out.name = name;
  }
  if (raw.collapsed !== undefined) {
    if (typeof raw.collapsed !== "boolean") return "collapsed 必须是布尔值";
    out.collapsed = raw.collapsed;
  }
  if (out.name === undefined && out.collapsed === undefined && out.parentId === undefined && out.order === undefined) return BAD_LABEL;
  return out;
}

export function parseCloudAgentAgentPatch(raw: unknown): CloudAgentAgentPatch | string {
  if (!isObj(raw)) return NEED_OBJ;
  const out = agentPatch(raw);
  if (typeof out === "string") return out;
  if (Object.keys(out).length === 0) return "没有要改的字段";
  return out;
}
