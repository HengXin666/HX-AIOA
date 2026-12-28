import type { CtxWorkspace } from "./mapping";
import { API_V1 } from "./constants";
import type { AgentFeatured, TokenAgentKind } from "./agent-kinds";
import type { AgentFace } from "./agent-face";
import type { CtxAgentBridge, CtxBridgeReused } from "./agent-pool";
import type { AgentTemplate } from "./agent-connect";
import type { ChatAgent } from "./chat";
import type { PromptId } from "./prompts";
import type { CtxReach } from "./gateway-online";
import type { AgentProgress, ProgressCard } from "./progress-card";
import type { Topic } from "./topic";
import type { CtxQuotaFill, DispatchStats } from "./agent-pick";
import type { CtxAgentGroup } from "./agent-handoff";

// 外接令牌 (#266): 按账号对外暴露过滤后的聊天上下文; 本地 Agent 与用户触发的云 Agent (#534) 都拿它, 范围 x 权限即项目级权限
export const CTX_TOKEN_PREFIX = "hxc_";
export const CTX_ID_PREFIX = "ctx_";
export const CTX_MENTION_PREFIX = "ctx:";
export const CTX_SOURCE_TYPE = "ctx";
export const ctxMention = (id: string): string => `${CTX_MENTION_PREFIX}${id}`;
// 机器人回帖的来源 id 与 @ 目标同形
export const ctxSourceId = ctxMention;

// 范围跟 #259 的层级走: 工作区 w:, 项目 j:, 域 d:, 单群 channel; 服务端实时展开, 新群自动可见
// 单群再带 topic (#844): 只是这个议题的成员, 只读议题卡与议题里的消息, 只在议题里被 @ 时开工 (切点 agent.topic.reach)
export type CtxScope =
  | { kind: "workspace"; id: `w:${string}` }
  | { kind: "project"; id: `j:${string}` }
  | { kind: "domain"; id: `d:${string}` }
  | { kind: "room"; channel: string; topic?: number };
export type CtxScopeKind = CtxScope["kind"];
export const CTX_SCOPE_KINDS: readonly CtxScopeKind[] = ["workspace", "project", "domain", "room"];
export const CTX_SCOPE_KIND_LABEL: Record<CtxScopeKind, string> = { workspace: "工作区", project: "项目", domain: "域", room: "群" };
export const CTX_TOPIC_LABEL = "议题";
/** 议题范围 (#844) 的议题 id; 别的范围没有。 */
export const ctxScopeTopic = (s: CtxScope): number | undefined => (s.kind === "room" ? s.topic : undefined);
// 切点 agent.topic.reach 的结果 (#844): 议题范围的令牌能读哪些议题, 能不能读群流; core 只这个议题, 不读群流
export type CtxTopicReach = { topics: number[]; stream: boolean };
export const ctxTopicReachCore = (topic: number): CtxTopicReach => ({ topics: [topic], stream: false });
// dispatch (#861): 经令牌看见并调度颁发人网关里的云 Agent, 相当于给颁发人加一个队友; 颁发时显式勾选才给
// register (#877): 经令牌给别的云 Agent 自助接入 (POST /ctx/register, 切点 agent.register.allow), 子令牌拿不到 register 与 dispatch; provision (#1212): 经令牌在颁发人的机器上开通工作区并配齐直授, 项目映射与 GitHub (POST /ctx/workspaces, 切点 agent.workspace.provision), 子令牌拿不到
export type CtxPerm = "read" | "listen" | "send" | "dispatch" | "register" | "provision";
export const CTX_PERMS: readonly CtxPerm[] = ["read", "listen", "send", "dispatch", "register", "provision"];
export const CTX_PERMS_OPT_IN: readonly CtxPerm[] = ["dispatch", "register", "provision"]; // 默认不勾的权限: 接入窗口的初始值去掉它们
export const CTX_PERMS_ANY_MODE: readonly CtxPerm[] = ["provision"]; // 和在群里怎么干活无关 (#1212): agent.grant.scope 的 core 按产品收窄时保留
export type CtxTrigger = "mention";
export const CTX_TRIGGERS: readonly CtxTrigger[] = ["mention"];

// 谁能 @ 这个机器人: 仅颁发者 (默认), 看得到本群的所有人, 或指定账号 (颁发者总在内)
export type CtxMentionMode = "self" | "all" | "list";
export const CTX_MENTION_MODES: readonly CtxMentionMode[] = ["self", "all", "list"];
export type CtxMention = { mode: CtxMentionMode; users?: string[] };
export const CTX_MENTION_DEFAULT: CtxMention = { mode: "self" };
export const CTX_MENTION_USERS_MAX = 100;

/** 账号 uid 能不能 @ 触发这把令牌; uid 为空表示发送者不是账号 (Agent, 插件, 其它外接), 只有 all 放行。 */
export function ctxMentionAllows(g: Pick<CtxGrant, "uid" | "mention">, uid: string | undefined): boolean {
  const m = g.mention ?? CTX_MENTION_DEFAULT;
  if (m.mode === "all") return true;
  if (!uid) return false;
  return uid === g.uid || (m.mode === "list" && !!m.users?.includes(uid));
}

// Agent 的三种模式 (#672, 主人 21:22): 只读 (不收 @, 不进候选); 桥接 (接了网关账号 target: @ 由服务端以接入人身份经网关转给它, 回复以它身份发回群, 它不主动发言); 读写 (有 listen, 自己收 @ 并在群里发言)
export type CtxAgentMode = "readonly" | "bridge" | "readwrite";
export const CTX_AGENT_MODE_LABEL: Record<CtxAgentMode, string> = { readonly: "只读", bridge: "桥接", readwrite: "读写" };
/** 只按接入方式推断, 不落库: 已接入的网关 Agent 不用重接就是桥接。 */
export const ctxAgentMode = (g: Pick<CtxGrant, "perms" | "triggers" | "target">): CtxAgentMode => (!g.triggers.includes("mention") ? "readonly" : g.target ? "bridge" : g.perms.includes("listen") ? "readwrite" : "readonly");
export const ctxHearsMention = (g: Pick<CtxGrant, "perms" | "triggers" | "target">): boolean => ctxAgentMode(g) !== "readonly";

// 机器人在群里的显示名就是主人起的名称 (#661), 颁发者另起一行; 系统管理员在实例设置显式打开前缀才显示 "{颁发者显示名}的{令牌名}"
export const CTX_NAME_JOIN = "的";
export const CTX_SETTING_ISSUER_PREFIX = "ctxIssuerPrefix";
export const ctxPrefixOn = (v: unknown): boolean => v === true;
export const ctxBotName = (issuer: string, name: string, prefix: boolean): string => (prefix && issuer ? `${issuer}${CTX_NAME_JOIN}${name}` : name);

// kind: 本地 Agent 或用户触发的云 Agent (#534); product: 主人点的产品 (#571), 本地按 CTX_PRODUCTS, 云按 CLOUD_PRODUCTS, 网页指引按它出写法与产品名
export type CtxGrant = {
  id: string;
  name: string;
  uid: string;
  kind: TokenAgentKind;
  product?: AgentProduct;
  // 接入人给它设的头像 id (#711); faceSeed: 第一次接入时给自己生成的二次元头像种子 (切点 agent.face.generate), 解析见 agent-face.ts
  avatar?: string;
  faceSeed?: string;
  scope: CtxScope;
  perms: CtxPerm[];
  triggers: CtxTrigger[];
  filter?: string;
  // 没有时按 CTX_MENTION_DEFAULT
  mention?: CtxMention;
  prefix: string;
  created: number;
  expires: number;
  used?: number;
  client?: string;
  // 第一次用令牌调 /ctx/* 的时间; 这一刻服务端在群里发 "已接入" (#534)
  joined?: number;
  // 接入链接 (agent-setup 页) 第一次被读取的时间 (#653, 切点 agent.grant.open); 接入进度第 4 步的依据
  opened?: number;
  // 接入说明经网关送到所选账号对话的时间 (#653); 接入进度第 2 步的依据
  delivered?: number;
  // 接入劝导 (#893): 桥接调度送达后还没报到, 重复调度时在同一对话追发的次数与最近一次时间
  nudged?: { n: number; at: number };
  // 接入时选的网关账号 (#640): 派活发到这里, 有它就走网关; null 表示管理里清掉 (自动同名匹配)
  target?: CtxGrantTarget | null;
  // 网关回复是否转进群归档 (#641): 没存按开, 显式 false 才不转
  archive?: boolean;
  // 桥接回复里的信息流 JSON 是否拆成卡片 (#710): 没存按开, 显式 false 才按原文
  feed?: boolean;
  // 主人在接入面板写的任务原话 (#693), 网页指引与直送的接入说明原样嵌进去
  task?: string;
  // 接入时选了同时接入工作区 (#612, #749): 有它才给 hxoa 登录, 不从关联的连接令牌数推; wsCheck 是报到自检的结果 (#2024), 能不能干活只看 wsBlockOf
  workspace?: boolean; wsCheck?: import("./ws-ready").CtxWsCheck;
  // 结议题时回到群里 (#881): 谁, 何时, 从哪个议题; 之后新开上游对话的初始化说明它现在在群里
  released?: { by: string; at: number; topic: number }; inits?: string[]; anchor?: string; stale?: { at: number; why: string }; // inits: 收过初始化说明 (接入说明直送或 agent-init) 的上游对话 (#2061): projectId, 发到 Agent 当前对话记 "@current"; 没收过的送活前先补原文; anchor: 接入说明 (agent-connect-deliver) 送到的对话 (#2107), 群范围桥接的活只进它; stale: 需重接 (要进别的对话被拦或批量体检标的), 调度时自动收回重接
  // 自助接入 (#877): 分组 (切点 agent.register.group) 与接它进来的父令牌 id
  group?: CtxAgentGroup;
  parent?: string; actions?: string[]; // actions (#2273): 这把令牌另可执行的插件写动作全名; 只有服务端颁发时按发起插件自己清单里的写动作填 (server/src/ctx/grant-actions.ts), 请求体与 CLI 填不进
  root?: boolean; // #1488: 全给, 读出时按种类允许集展开 (agentRootPerms), 以后新增的权限自动包含; 没存按否
  permsLog?: CtxPermsChange[]; replace?: import("./agent-replace").CtxReplace; shadowOf?: string; // permsLog: 颁发人在线改权限的审计 (#882), 新的在后, 只留最近 CTX_PERMS_LOG_MAX 条; replace / shadowOf: 无损替换 (#2153) 原授权记进度与换前换后, 影子行 (先拿新令牌, 切换后拿旧令牌) 记它替的是谁, 不进名单不收 @
};
// by: 改的人 uid; from / to: 改前改后的 perms
export type CtxPermsChange = { by: string; at: number; from: CtxPerm[]; to: CtxPerm[] };
export const CTX_PERMS_LOG_MAX = 20;
// projectId 由服务端自动接入时写入 (#645): 接入说明发到的那个对话, 之后派活进同一个对话
export type CtxGrantTarget = { gateway: string; agentId: string; accountId?: string; projectId?: string };

// 过滤器: 账号在设置里声明, 令牌引用, Agent 看不到; drop / mask 命中即停, redact / alias 可叠加
export type CtxMatchKind = "text" | "file" | "card" | "bundle";
export const CTX_MATCH_KINDS: readonly CtxMatchKind[] = ["text", "file", "card", "bundle"];
export type CtxMatch = { from?: string[]; rooms?: string[]; kinds?: CtxMatchKind[]; text?: string };
type NonEmpty<T> = [T, ...T[]];
// 丢弃 / 屏蔽 / 换名字至少要一个条件, 否则作用于每一条消息; 打码的 pattern 本身就是条件
export type CtxMatchSome = CtxMatch & ({ from: NonEmpty<string> } | { rooms: NonEmpty<string> } | { kinds: NonEmpty<CtxMatchKind> } | { text: string });
export type CtxRule =
  | { when: CtxMatchSome; do: "drop" }
  | { when: CtxMatchSome; do: "mask"; with?: string }
  | { when: CtxMatch; do: "redact"; pattern: string; with?: string }
  | { when: CtxMatchSome; do: "alias"; as: string };
export type CtxRuleAction = CtxRule["do"];
// 编辑中的规则: 条件可以还没填, 过了 ctxRuleProblem 才是 CtxRule
export type CtxRuleDraft = { [A in CtxRuleAction]: Omit<Extract<CtxRule, { do: A }>, "when"> & { when: CtxMatch } }[CtxRuleAction];
export const CTX_RULE_ACTIONS: readonly CtxRuleAction[] = ["drop", "mask", "redact", "alias"];
export type CtxFilter = { id: string; name: string; v: 1; rules: CtxRule[] };
export const CTX_MASK_TEXT = "[已屏蔽]";
export const CTX_REDACT_TEXT = "***";

// 对外的消息形状: 由 Envelope 归一而来, 过滤与渲染都只看它
export type CtxMsgKind = "text" | "image" | "file" | "card" | "feed" | "mail" | "bundle";
export type CtxQuote = { seq: number; from: string; name: string; text: string };
export type CtxAttach = { type: string; summary: string; handle: string };
export type CtxBundleItem = { from: string; name: string; text: string };
export type CtxBundleCard = { count: number; head: CtxBundleItem[]; room?: string };
export type CtxMsg = {
  seq: number;
  ts: number;
  room: string;
  roomName?: string;
  from: string;
  name: string;
  kind: CtxMsgKind;
  text: string;
  bot?: boolean;
  masked?: boolean;
  gone?: boolean;
  quote?: CtxQuote;
  attach?: CtxAttach;
  bundle?: CtxBundleCard;
  mentions?: string[];
};

// 接口: 都在 /api/v1/ctx/, Bearer 外接令牌
export const PATH_CTX = `${API_V1}/ctx`;
// GET 看自己; DELETE 结束自己 (干完活自行吊销, 用户触发的云 Agent 用 hxaioa ctx done)
export const PATH_CTX_ME = `${PATH_CTX}/me`;
export const PATH_CTX_ROOMS = `${PATH_CTX}/rooms`;
export const PATH_CTX_MESSAGES = `${PATH_CTX}/messages`;
export const PATH_CTX_THREAD = `${PATH_CTX}/thread/{seq}`;
// 回合结果 (#1117): 收得到这一回合的操作状态就读得到它的结果, 别的议题里的回合也行
export const PATH_CTX_TURN = `${PATH_CTX}/turn/{seq}`;
export const PATH_CTX_BUNDLE = `${PATH_CTX}/bundle/{seq}`;
export const PATH_CTX_SEARCH = `${PATH_CTX}/search`;
export const PATH_CTX_LISTEN = `${PATH_CTX}/listen`;
export const PATH_CTX_SEND = `${PATH_CTX}/send`;
export const PATH_CTX_FILE = `${PATH_CTX}/file/{id}`;
export const PATH_CTX_WORKING = `${PATH_CTX}/working`;
// 调度网关 Agent (#861, 要 dispatch 权限, 切点 ctx.dispatch.*): 列出颁发人网关里的 Agent, 发活, 按 messageId 取回复
export const PATH_CTX_AGENTS = `${PATH_CTX}/agents`;
export const PATH_CTX_AGENTS_STALE = `${PATH_CTX}/agents/stale`; // 存量污染接入体检 (#2107): GET 只列颁发人不能再用的群范围桥接, POST 标需重接, 带 {"revoke":true} 一并收回
export const PATH_CTX_DISPATCH = `${PATH_CTX}/dispatch`;
export const PATH_CTX_DISPATCH_BRIDGE = `${PATH_CTX}/dispatch-bridge`; // 调度经桥接 (#893): 给网关 Agent 颁桥接令牌接进群 / 议题, 接入说明由服务端直送它本人; 结议题后经令牌让它回群或删除
export const PATH_CTX_GRANT_RELEASE_BY_CTX = `${PATH_CTX}/grants/{id}/release`;
export const PATH_CTX_DISPATCH_REPLY = `${PATH_CTX}/dispatch/{messageId}`;
// 改名与移组 (#877, 要 dispatch 权限, 切点 ctx.dispatch.patch): 用网关自己的工作区元数据接口改, 名字与分组同网关侧栏
export const PATH_CTX_AGENT = `${PATH_CTX}/agents/{gateway}/{agentId}`;
// 列表过滤 (#877): ?group=<分组名或 id> 只列这一组, ?full=1 只列额度满的 (隐含 quota=1), ?quota=1 带额度
// ?pick=1 (#1158): 另给 pick (可派的按切点 ctx.dispatch.pick 排好, 已接入空闲有额度的在前) 与 stats; 隐含 quota=1
export const CTX_AGENTS_QUERY = { quota: "quota", group: "group", full: "full", platform: "platform", pick: "pick" } as const;
/** 一项额度: 已用 / 总量 (unit 为 percent 时都是百分数)。 */
export type CtxQuotaMeter = { label: string; used: number; limit: number; unit: string };
/**
 * 颁发人网关里一个可调度的云 Agent; group / groupId 是网关侧栏的分组; busy: 网关快照报忙 (只在网关桌面界面开着时有, 快照动态 2 小时没更新的当残留不算, #2256), 或经本服务发给它的活还在跑 (busySource 说是哪个); activityAt: 网关报忙时快照里它最近一次活动的时刻 (毫秒, #2254), 看快照陈不陈;
 * quotaLeft 是账号最紧一项剩余 %, quotaFull 是每项都没用, quotaMeters 是各项已用 / 总量 (要 ?quota=1, 网关一次 GET /quota 全取)。
 */
export type CtxGatewayAgent = { gateway: string; gatewayName: string; agentId: string; name: string; accountId?: string; platform?: string; groupId?: string; group?: string; busy: boolean; busySource?: "gateway" | "run" | "bridge"; activity?: string; activityAt?: number; bridge?: CtxAgentBridge; quotaLeft?: number; quotaFull?: boolean; quotaMeters?: CtxQuotaMeter[]; quotaError?: string; attached?: boolean; localOnly?: boolean; quotaOut?: boolean; quotaResetAt?: number; refused?: import("./dispatch-fail").CtxAgentRefused };
// group: 分组名或 id; create 为真时没有这个名字的分组就新建
export type CtxAgentPatchReq = { name?: string; group?: string; create?: boolean };
// errors: 取不到工作区 (或额度) 的网关与原因, 其余网关照常列出; groups: 各网关的分组 (过滤与移组用)
// attached (#1158): 在 AIOA使用中 下 (已接入); pick / stats: ?pick=1 时给, 见 agent-pick.ts; refused / fails (#1294): 拒接标记 (不进可派) 与四类累计次数, 见 dispatch-fail.ts
// quotaOut / quotaResetAt (#1158 P3): 读数剩 0 或派活收到过 402 就是额度用完, 恢复时刻毫秒 (402 没带时先按 CTX_QUOTA_OUT_HOLD_MS 算); 见 server/src/ctx/quota-out.ts
export type CtxAgents = { agents: CtxGatewayAgent[]; quotaFill?: CtxQuotaFill[]; pick?: CtxGatewayAgent[]; stats?: DispatchStats; groups?: Array<{ gateway: string; id: string; name: string; parentId?: string; count: number }>; errors?: Array<{ gateway: string; error: string }>; fails?: Record<import("./dispatch-fail").DispatchFailKind, number> };
// 发活: 默认发到 Agent 当前对话; projectId 发到那个对话; fresh 在它的账号下新开对话 (title 是对话标题); cid 是去重键 (#880), 同一令牌同一 cid 10 分钟内只发一次
// workspace (#1636) 默认带, 只读看看要 workspace: false 加 readonly: true; name 必填 (#906): 调度接入强制改名 "业务职位-小名", 如 网关开发-白泽 (复用已有令牌时不改, #1251); cid (#998): 去重键, 同一令牌同一 cid 10 分钟内只接一次, 重复回原结果带 dup; auto (#1929): 系统自己挑的人 (dispatch auto, 自动换人), 接前按 pickBlock 核额度, 可转给议题里已有的人; 不带是点名, 只认这一个人
export type CtxDispatchBridgeReq = { gateway: string; agentId: string; room: string; topic?: number; name: string; workspace?: boolean; readonly?: true; cid?: string; reconnect?: true; auto?: true; scope?: CtxScope }; // scope 服务端内部: 取消重开按旧令牌原范围重颁 (#2209), 不从请求体解析
// placed: 接入前移到的分组路径 (AIOA使用中/<平台>/调度中) 与改成的名字; 劝导重复调度时没有
// workspaceReport: --workspace 时颁发的逐项结果 (#926), 有跳过项时调度方据此知道哪项没进工作区
export type CtxDispatchBridged = { grant: CtxGrant; delivered: true; nudged?: number; placed?: CtxAgentPlaced; workspaceReport?: CtxWsItem[]; dup?: true; reused?: CtxBridgeReused; renewed?: { from: string; why: string } }; // renewed (#2107): 旧接入不能复用 (换议题或需重接), 已收回 from 并新接
export type CtxAgentPlaced = { groupId: string; path: string[]; name: string };
export const CTX_AGENT_NAME_RE = /^[^\s-][^-]{0,30}-[^\s-].{0,30}$/;
export const CTX_AGENT_NAME_HINT = "名字要写 业务职位-小名, 如 网关开发-白泽";
// 调度接入落的叶子分组: AIOA使用中 / <平台> / 调度中; 平台取不到时用这个名
export const CTX_DISPATCH_LEAF = "调度中";
export const CTX_DISPATCH_NO_PLATFORM = "其他平台";
/** 桥接释放后回 未使用/<平台>/空闲 (#906, 切点 ctx.dispatch.unplace) */
export const CTX_RELEASE_LEAF = "空闲";
/** 额度用完且没在干活的移到 未使用/<平台>/额度用完 (#1158 P3, 切点 ctx.dispatch.recycle), 移出待命池 */
export const CTX_QUOTA_OUT_LEAF = "额度用完";
/** 派活收到 402 而上游没给恢复时刻时, 先当这么久后恢复, 到点再看读数 */
export const CTX_QUOTA_OUT_HOLD_MS = 3_600_000;
// 接入劝导上限 (#893): 每把令牌最多追发几次, 两次之间至少隔多久; 用尽后调度报错让调度方换账号
export const CTX_NUDGE_MAX = 3;
export const CTX_NUDGE_GAP_MS = 120_000;
export type CtxDispatchReq = { gateway: string; agentId: string; text: string; projectId?: string; fresh?: boolean; title?: string; cid?: string };
// dup (#998): 同 cid 重复, 回的是原来那次的结果, 没有再发
export type CtxDispatched = { messageId: string; gateway: string; agentId: string; accountId?: string; projectId?: string; dup?: true };
// 取回复: pending 为真时还在生成或还没回; status 是网关回调记下的完成情况
// waited: 带 ?wait= 时服务端真挂起过 (#1169), 旧服务端不给, 客户端据此决定还要不要自己退避
export type CtxDispatchReply = { messageId: string; pending: boolean; text?: string; status?: string; error?: string; waited?: true };
// 颁发账号自己管理 (账号登录态): 令牌与过滤器
export const PATH_CTX_GRANTS = `${API_V1}/ctx-grants`;
export const PATH_CTX_GRANT = `${API_V1}/ctx-grants/{id}`;
// 桥接 Agent 重置 (#811, 切点 agent.bridge.reset): 同一网关账号新开对话重发接入语, 令牌换新; 只有接入人
export const PATH_CTX_GRANT_RESET = `${PATH_CTX_GRANT}/reset`;
export type CtxGrantReset = { grant: CtxGrant };
export const PATH_CTX_FILTERS = `${API_V1}/ctx-filters`;
export const PATH_CTX_FILTER = `${API_V1}/ctx-filters/{id}`;
// 群成员看本群有哪些外接机器人在读 (在读提示与 @ 选择器), 账号登录态
export const PATH_CHAT_CTX = `${API_V1}/chats/{channel}/ctx`;
// @ 投递状态 (#661, 切点 agent.mention.status): 一条消息里 @ 到的每个外接 Agent 送没送到, 只给发消息的人看
export const PATH_CHAT_MENTION_STATUS = `${API_V1}/chats/{channel}/mentions/{seq}`;
// 回合卡的完整执行记录 (#712, 切点 agent.turn.record): seq 是发起这回合的那条 @ (卡上 face.src); 接入人与能 @ 它的群成员可看
export const PATH_CHAT_TURN_RECORD = `${API_V1}/chats/{channel}/turns/{seq}/record`;
export const TURN_RECORD_LIMIT = 100;
export const TURN_RECORD_DENIED = "只有接入它的人与能 @ 它的群成员能看执行记录";
export const TURN_RECORD_NONE = "它没有经网关的对话, 没有执行记录";
// 记录里每条: role 是谁说的, text 是正文 (Markdown), steps 是这条里的操作, media 是这条里的图片与文件 (生成的图, 附件), at 是时间; mine 是这一回合内的
export type TurnRecordItem = { id: string; role: "user" | "assistant"; text: string; at: number; steps?: { name: string; status: "running" | "done" | "error"; summary?: string }[]; media?: import("./plugin-cloud-agent").CloudMedia[]; live?: string; mine?: boolean };
export type TurnRecord = { agent: string; owner: string; items: TurnRecordItem[]; note?: string };
// forwarded / replied (#672): 经网关接入的, 服务端以接入人身份转给它, 它的回复发回本群
// 桥接 Agent 的工作状态 (#681): 它不上报, 服务端按转发记录替它算, 并进在线状态 typing 的 work; 读写模式 Agent 的 typing 没有 work, 当工作中
export type CtxWorkState = "working" | "failed" | "timeout";
// due: 到这个时间 (ms) 还是工作中就当超时, 客户端不等推送自己翻; at (#1490): 这一回合最近一次动静的时间 (ms), 全局 Agent 状态写最后活动
// live (#712): 工作中时上游此刻在做什么 (思考 / 正在执行 X), 服务端盯梢时取来; 没有时两端写 "工作中"
export type CtxWork = { state: CtxWorkState; reason?: string; due?: number; live?: string; at?: number };
export const CTX_WORK_LABEL: Record<CtxWorkState, string> = { working: "工作中", failed: "出错", timeout: "超时" };
// 网关自己 30 分钟回调 interrupted (带它的原因), 多等 1 分钟让它优先; 回调根本不来才由这里判超时
export const CTX_BRIDGE_TIMEOUT_MS = 31 * 60_000;
// 出错与超时在状态行留这么久
export const CTX_WORK_SHOW_MS = 2 * 60_000;
// 网关回调只说明第一条回复写完 (#681 方案 A): 回调后接着盯网关会话, 这么久没有新回复就停, 回合落定
export const CTX_BRIDGE_QUIET_MS = 30 * 60_000;
// 逐条回调的网关 (#756, #776): 上游还在跑就会接着回调, 长任务的回复可能隔几十分钟, 不按 30 分钟静默停; 只在 final, 下一条用户消息, 或这么久没新回复时停
export const CTX_BRIDGE_PUSH_QUIET_MS = 6 * 60 * 60_000;
// 逐条回调的网关 final 丢了或迟迟不到时: 盯梢取会话见上游已不在跑 (没有进行中的块), 最后一条回复后安静这么久就落定回合, 不干等 final 或 6 小时
export const CTX_BRIDGE_IDLE_MS = 2 * 60_000;
// 桥接调度 (#723): 每把令牌最多这么多个群同时在跑 (有等回调的转发), 其余先来先到排队; 共用一个上游对话的接法只有 1 个
export const CTX_BRIDGE_SLOTS = 3;
export const ctxQueueText = (n: number): string => `排队中 第${n}`;
// 桥接失败的两半: 出了什么事, 下一步; 网关给的错误插在中间 (#681)
const BRIDGE_FAIL = { sendFail: ["网关没送到", "请接入它的人看下网关后再 @"], replyFail: ["它回复出错", "可以稍后再 @ 一次"] } as const;
export type MentionDeliveryState = "delivered" | "waiting" | "forwarded" | "replied" | "failed";
export type MentionDelivery = { id: string; name: string; state: MentionDeliveryState; reason?: string };
export type MentionDeliveries = { items: MentionDelivery[] };
// 令牌结束后找不到名字时状态行显示的字 (#671): 服务端给空, 或老服务端给回令牌 id (id 是 ctx:<令牌 id>) 时都换成它
export const MENTION_ENDED_NAME = "已结束的 Agent";
export const mentionName = (d: Pick<MentionDelivery, "id" | "name">): string => (!d.name || `${CTX_MENTION_PREFIX}${d.name}` === d.id ? MENTION_ENDED_NAME : d.name);
export const MENTION_STATE_LABEL: Record<MentionDeliveryState, string> = { delivered: "已送达", waiting: "等它来取", forwarded: "已转发", replied: "已回复", failed: "送达失败" };
/** 还会变的状态: 变了服务端推 mention_status 帧 (#1169), 端上不再定时问。 */
export const mentionPending = (d: Pick<MentionDelivery, "state">): boolean => d.state === "waiting" || d.state === "forwarded";
// 失败原因写成用户能照着做的: 为什么没送到, 下一步找谁做什么
export const MENTION_REASON = {
  gone: "它已结束或过期, 重新接入后再 @",
  pending: "它还没接入成功, 接入后再 @",
  owner: "它不收群里的 @, 只接接入它的人在对话里说的需求",
  readonly: "它只读群消息, 不收 @",
  denied: "它只收接入它的人的 @, 请对方放开谁能 @ 它",
  missed: "它读不到本群或被过滤, 请接入它的人放开后再 @",
  topic: "它只在接入它的那个议题里干活, 去议题里 @ 它", depth: "机器人之间接力 @ 太深, 不再触发; 请人 @ 它, 或带 --cause 指向触发你的那条再 @",
  waiting: "它现在没在听, 上线后会收到",
  forwarding: "正在经网关转给它",
  forwarded: "已经网关以接入它的人的身份转给它, 回复会发回本群",
  replied: "它的回复已发回本群",
  sendFail: `${BRIDGE_FAIL.sendFail[0]}, ${BRIDGE_FAIL.sendFail[1]}`,
  replyFail: `${BRIDGE_FAIL.replyFail[0]}, ${BRIDGE_FAIL.replyFail[1]}`,
  timeout: `${CTX_BRIDGE_TIMEOUT_MS / 60_000} 分钟没等到网关回调, 网关可能离线, 可以再 @ 一次`,
  still: "它还在跑, 只是久没回调, 回复到了会发回本群",
  queued: "它正在别的群干活, 排着队, 轮到时自动转给它",
  relaying: "正在转进它建定时任务的对话",
  patrol: "它下一轮巡群时处理",
} as const;
// 网关原话放得下整句 (#2305): 80 字会把 "云端 POST /accounts/<账号>/projects/<对话>/messages 20 秒没回" 截在路径中间, 看不到是超时还是报错
const CAUSE_MAX = 400;
// 额度用完单列 (#2305): 不再记成 "网关没送到"
const QUOTA_FAIL = ["额度用完", "换有额度的人或等额度恢复再 @"] as const;
/** 网关往云端那一跳失败的类别 (#2305): 发之前读网关就超时 (肯定没发出, 可直接重来), 发消息超时 (网关可能已收下, 先看对话再重来), 网关接口报错, 连不上网关。 */
export type GatewayHop = "pre_send_timeout" | "send_timeout" | "upstream_status" | "unreachable";
export const GATEWAY_HOP_LABEL: Record<GatewayHop, string> = { pre_send_timeout: "发之前读网关超时, 没发出", send_timeout: "发消息超时, 网关可能已收下", upstream_status: "网关接口报错", unreachable: "连不上网关" };
const HOP_TIMEOUT_RE = /^云端 (GET|POST|PUT|PATCH|DELETE) \S+ \d+ 秒没回/;
/** 从网关原话认出这一跳的类别; 认不出给 undefined (原话照写, 不贴类别)。只有 POST 发消息算 "可能已收下", 别的读超时都还没发。 */
export function gatewayHopOf(cause: string): GatewayHop | undefined {
  const t = HOP_TIMEOUT_RE.exec(cause);
  if (t) return t[1] === "POST" && /\/messages\b/.test(cause) ? "send_timeout" : "pre_send_timeout";
  if (/^云端接口返回 \d+/.test(cause)) return "upstream_status";
  if (/^连不上云端/.test(cause)) return "unreachable";
  return undefined;
}
/** 桥接失败的原因带上网关给的错误 (#681), 紧跟出了什么事: "它回复出错 (超过 30 分钟仍未回完), 可以稍后再 @ 一次"; 状态行与投递状态同一句。
 * 送达失败认得出网关一跳的类别时写在前头 (#2305): "网关没送到 [发消息超时, 网关可能已收下] (原话), ..."; quota 是额度用完, 单独一句。 */
export const bridgeFailReason = (kind: "sendFail" | "replyFail" | "quota", cause?: string): string => {
  const c = (cause ?? "").replace(/\s+/g, " ").trim().slice(0, CAUSE_MAX);
  if (kind === "quota") return c ? `${QUOTA_FAIL[0]} (${c}), ${QUOTA_FAIL[1]}` : `${QUOTA_FAIL[0]}, ${QUOTA_FAIL[1]}`;
  const hop = kind === "sendFail" && c ? gatewayHopOf(c) : undefined;
  return c ? `${BRIDGE_FAIL[kind][0]}${hop ? ` [${GATEWAY_HOP_LABEL[hop]}]` : ""} (${c}), ${BRIDGE_FAIL[kind][1]}` : MENTION_REASON[kind];
};
export const mentionStatusLine = (d: MentionDelivery): string => (d.reason && d.state === "failed" ? `${MENTION_STATE_LABEL[d.state]}: ${d.reason}` : MENTION_STATE_LABEL[d.state]);
/** 一条在线状态的工作状态: 没有 work 是读写模式 Agent 自己报的处理中, 当工作中; 到 due 还在工作中就是超时。 */
export const ctxWorkOf = (e: { work?: CtxWork }, now: number): CtxWork => {
  const w = e.work ?? { state: "working" };
  return w.state === "working" && w.due !== undefined && now >= w.due ? { state: "timeout", reason: MENTION_REASON.timeout } : w;
};
// 一把令牌在一个群的一次桥接转发: forwarded 等回调, watching 回调后盯会话 (首段已发回), replied 落定, failed 失败; done 是落定时间, watching 时是最近一条新回复的时间, forwarded 时是网关最近一次说会话还在跑的时间 (#790, 0 是没说过)
// live 是盯梢最近取到的上游动态 (#712), 回合落定后不用; queued (#723) 是坑满排着队还没转, live 是 "排队中 第N"
export type CtxBridgeRow = { state: "forwarded" | "watching" | "replied" | "failed" | "queued"; at: number; done: number; reason: string; live?: string };
// 这一回合最晚到何时: 等回调 31 分钟 (网关说还在跑就从那时再算, #790); 盯梢由服务端在 30 分钟没新回复时结束, 这里从最近一条新回复起多给 1 分钟兜底
const turnEnd = (r: CtxBridgeRow): number => (r.state === "forwarded" ? Math.max(r.at, r.done) : r.done) + (r.state === "forwarded" || r.state === "watching" ? CTX_BRIDGE_TIMEOUT_MS : 0);
/** 一次转发的回合还在不在进行 (#681), 工作中何时结束只在这里判: 等回调没过 31 分钟, 或回调后还在盯会话。 */
export const ctxBridgeTurnOpen = (r: CtxBridgeRow, now: number): boolean => (r.state === "forwarded" || r.state === "watching") && now < turnEnd(r);
/** 切点 agent.mention.work 的 core (#681): 回合还在进行 (ctxBridgeTurnOpen) 就是工作中 (等回调的截止按最新一次); 否则最后落定的那次是失败或超时且不到 2 分钟就带原因显示; until 是这条状态在客户端留到什么时候。 */
export function ctxBridgeWork(rows: readonly CtxBridgeRow[], now: number): { work: CtxWork; until: number } | null {
  const live = rows.filter((r) => ctxBridgeTurnOpen(r, now));
  if (live.length) {
    const until = Math.max(...live.map(turnEnd)) + CTX_WORK_SHOW_MS;
    const waiting = live.filter((r) => r.state === "forwarded");
    // 最新一回合的上游动态 (#712)
    const doing = [...live].sort((a, b) => b.at - a.at).find((r) => r.live)?.live;
    // 只有等回调的才有截止 (到点客户端自己翻超时); 盯梢中的由服务端结束时推帧
    const base: CtxWork = waiting.length ? { state: "working", due: Math.max(...waiting.map(turnEnd)) } : { state: "working" };
    return { work: doing ? { ...base, live: doing } : base, until };
  }
  // 排队的没有截止 (轮到才转), 状态行按工作中写排第几
  const queued = rows.filter((r) => r.state === "queued").at(-1);
  if (queued) return { work: { state: "working", live: queued.live || ctxQueueText(1) }, until: now + CTX_BRIDGE_TIMEOUT_MS };
  const last = rows.reduce<CtxBridgeRow | null>((a, r) => (!a || turnEnd(r) > turnEnd(a) ? r : a), null);
  if (!last || last.state === "replied" || last.state === "watching" || turnEnd(last) + CTX_WORK_SHOW_MS <= now) return null;
  const work: CtxWork = last.state === "failed" ? { state: "failed", reason: last.reason || MENTION_REASON.replyFail } : { state: "timeout", reason: MENTION_REASON.timeout };
  return { work, until: turnEnd(last) + CTX_WORK_SHOW_MS };
}
/** 输入框上方的工作轨 (#712, 同安卓 ChatWorkRail): 工作中的 Agent 各一行, text 是上游此刻在做什么, 没有时 "X 工作中"; 出错与超时仍在状态行。 */
export function agentWorkRail(bots: readonly { id: string; name: string; work?: CtxWork }[], now: number): { id: string; name: string; text: string; live: boolean }[] {
  const seen = new Set<string>();
  return bots.flatMap((b) => {
    const w = ctxWorkOf(b, now);
    if (w.state !== "working" || seen.has(b.id)) return [];
    seen.add(b.id);
    return [{ id: b.id, name: b.name, text: w.live ? `${b.name}: ${w.live}` : `${b.name} ${CTX_WORK_LABEL.working}`, live: !!w.live }];
  });
}
/** 状态行里 Agent 那几段: 出错与超时各一段带原因排在前面 (更要紧, 窄屏截断时也先看到), 工作中的并成 "甲, 乙 工作中" 在后。 */
export function agentWorkParts(bots: readonly { name: string; work?: CtxWork }[], now: number): string[] {
  const all = bots.map((b) => ({ name: b.name, w: ctxWorkOf(b, now) }));
  const busy = [...new Set(all.filter((b) => b.w.state === "working").map((b) => b.name))];
  const ended = all.filter((b) => b.w.state !== "working").map((b) => `${b.name} ${CTX_WORK_LABEL[b.w.state]}${b.w.reason ? `: ${b.w.reason}` : ""}`);
  return [...ended, ...(busy.length ? [`${busy.join(", ")} ${CTX_WORK_LABEL.working}`] : [])];
}
// 临时对话 (切点 ui.chat.agent.chat) 没嵌对话时的一句说明: 不收群 @ 的说去对话里说; 送达失败时不写 (失败原因已说清下一步, 不叫人重复刚失败的动作), 返回空串
export const AGENT_CHAT_NOTE = {
  noGroupAt: "它不收群里的 @, 只接接入它的人在对话里说的需求。",
  gateway: "群里 @ 它的消息经网关以接入它的人的身份转给它, 回复续在本群它的那条消息里。",
  group: "它在群里回复, 没有单独的对话。",
  ask: "在群里 @ 它说事。",
} as const;
// 定时巡群接了网关账号 (#754): 群里 @ 它的消息转进它建定时任务的对话, 对话名同提示词 agent-patrol-mention 的 "关于<title>的任务"; delivered 是这条已转到
export const pollTaskChat = (title: string): string => `「关于${title}的任务」`;
export const pollChatNote = (title: string, delivered: boolean): string =>
  delivered ? `已转进它的${pollTaskChat(title)}对话, 它会在群里回复。` : `群里 @ 它的消息会马上转进它的${pollTaskChat(title)}对话, 它在群里回复。`;
export const agentChatNote = (bot: Pick<CtxChatBot, "canMention" | "target"> | undefined, failed: boolean): string =>
  failed ? "" : bot?.target ? AGENT_CHAT_NOTE.gateway : bot && !bot.canMention ? AGENT_CHAT_NOTE.noGroupAt : `${AGENT_CHAT_NOTE.group}${AGENT_CHAT_NOTE.ask}`;
// 从投递状态打开临时对话时回显那条群消息 (两端都取被点的那条群消息正文, 过长截断), 让人核对送的是什么
export const MENTION_ECHO = "你在群里 @ 它说的";
export const MENTION_ECHO_MAX = 80;
export const mentionEcho = (text: string): string => {
  const t = text.replace(/\s+/g, " ").trim();
  return `${MENTION_ECHO}: ${t.length > MENTION_ECHO_MAX ? `${t.slice(0, MENTION_ECHO_MAX)}…` : t}`;
};
// 具名切点 (#661): @ 候选 (来源, 分段, 去重, 排除只读) 与消息气泡里按 mentions 整段高亮; core: 两端 mention-groups / MentionGroups 与 MessageText / LiuliText
export const POINT_MENTION_CANDIDATES = "ui.chat.mention.candidates";
export const POINT_MESSAGE_MENTION = "ui.chat.message.mention";
// 对标 QQ 的两个手势 (#689): 长按头像直接 @ 他; 消息左滑引用 (引用即 @)。安卓 kit 同值 (ChatGestures.kt)
export const POINT_AVATAR_LONG = "ui.chat.avatar.long";
export const POINT_MESSAGE_SWIPE = "ui.chat.message.swipe";
// 具名切点 (#773, Web 先落): Agent 行的菜单, 右栏与子页同一份 (入参 { channel, agent, mine, manage, owner }, 结果 菜单项; core: 和它对话, 管理, 改名与头像, 复制名字, 我接入的加 移出群);
// 输入框左上角工作中胶囊与弹层 (入参 { channel, items }, core: ChatAgentRail); 侧栏全局 Agent 状态 (入参 AgentBoard, core: Web AgentBoardItem, #1490);
// 回合卡多轮回复的画法 (入参 { parts, live }, core: TurnThread)
export const POINT_RAIL_AGENT_MENU = "ui.chat.rail.agent.menu";
export const POINT_WORK_PILL = "ui.chat.work.pill";
export const POINT_WORK_GLOBAL = "ui.shell.work.global";
export const POINT_TURN_THREAD = "ui.chat.turn.thread";
// 群里的 Agent 列表 (右栏 Agent 段与 群里的 Agent 子页同一件): 入参 { channel, polls, bots, agents, ctxOff, pages }, 结果 { rows, more }; core: Web agent-list-model 的 agentEntries + agentPage
export const POINT_AGENTS_LIST = "ui.chat.agents.list";
export const LONG_PRESS_MS = 500;
// 左滑多远算引用, 最多跟手多远 (像素 / dp)
export const SWIPE_QUOTE_AT = 64;
export const SWIPE_QUOTE_MAX = 96;
// @ 候选与右栏同一批 Agent (#661): 右栏列本群全部 (外接令牌 + 定时巡群), 已接入但不收 @ 的标只读, 没接入的 (只给接入人) 标未接入; @ 候选只取收 @ 的: 已接入且 canMention 的外接令牌, 加定时巡群。安卓 proto AgentKinds 同规则
export const MENTION_AGENTS_LABEL = "Agent";
export const AGENT_READ_ONLY = CTX_AGENT_MODE_LABEL.readonly;
export const AGENT_NOT_JOINED = "未接入";
/** 议题范围的 (#844) 只进它那个议题的候选, 群流与别的议题不列; topic 是输入框所在的议题。 */
export const ctxBotMentionable = (b: Pick<CtxChatBot, "joined" | "canMention" | "topic">, topic?: number): boolean => b.joined && b.canMention && (b.topic === undefined || b.topic === topic);
/** 右栏, 候选与弹窗的模式标 (#672): 未接入, 否则 只读 / 桥接 / 读写; 旧服务端没给 mode 时按能不能 @ 推。 */
export const ctxBotTag = (b: Pick<CtxChatBot, "joined" | "canMention" | "mode">): string => (!b.joined ? AGENT_NOT_JOINED : CTX_AGENT_MODE_LABEL[b.mode ?? (b.canMention ? "readwrite" : "readonly")]);
/** 定时巡群在听: presence 里它的 id 是群密钥 id (名单里不给), 按名字认。 */
// 定时巡群被 @ (#752): 接入时选了网关账号 (有账号与对话) 的马上转进它建定时任务的对话 (切点 agent.trigger.deliver), 否则等下一轮巡群; 两端 @ 候选备注按它写
export const pollRelays = (a: Pick<ChatAgent, "target">): boolean => !!(a.target?.accountId && a.target.projectId);
export const POLL_AT_NOTE = { now: "即时收 @", next: "定时收 @" } as const;
export const pollAtNote = (relays: boolean): string => POLL_AT_NOTE[relays ? "now" : "next"];
// 任务标题 (#752): AIOA 不存定时任务的标题, 网关也不给; 取接入时任务原话的第一行 (截短), 没写任务用名字; 提示词与成员可见名单 (CtxPollAgent.taskTitle) 同源
export const POLL_TITLE_MAX = 30;
export function pollTaskTitle(a: Pick<ChatAgent, "name" | "task">): string {
  const line = a.task?.split("\n").map((l) => l.trim()).find(Boolean);
  if (!line) return a.name;
  return line.length > POLL_TITLE_MAX ? `${line.slice(0, POLL_TITLE_MAX)}…` : line;
}
// 转发要这么久还没记为已处理, 投递状态改说下一轮巡群处理 (没转成也会在下一轮处理)
export const PATROL_RELAY_MS = 60_000;
export const pollListening = (p: Pick<CtxPollAgent, "name">, listening: readonly { name: string }[]): boolean => listening.some((e) => e.name === p.name);

export type CtxFormat = "text" | "json";
export const CTX_FORMATS: readonly CtxFormat[] = ["text", "json"];
export const CTX_DEFAULT_FORMAT: CtxFormat = "text";
export const CTX_DEFAULT_LIMIT = 50;
export const CTX_MAX_LIMIT = 200;
export const CTX_DEFAULT_MAX_CHARS = 500;
// max_chars=0: 单条不截, 全文 (#872); hxaioa 读命令默认用它
export const CTX_FULL_CHARS = 0;
export const CTX_BUDGET_CHARS = 24_000;
export const CTX_QUOTE_CHARS = 20;
export const CTX_CONTEXT_COUNT = 30;
export const CTX_DEFAULT_WAIT_S = 55; // listen 不带 wait 挂满上限 (#2003): 空等一轮进主 DO 3 次, 轮长 25 → 55 s 约减半; 有触发照旧马上回
export const CTX_MAX_WAIT_S = 55;
export const CTX_TTL_DEFAULT_DAYS = 90;
export const CTX_TTL_MAX_DAYS = 365;
export const CTX_SETTING_TTL = "ctxTtlDays";
/** 有效期天数 (颁发的 ttlDays 与设置键 ctxTtlDays 同一规则): 1 到 CTX_TTL_MAX_DAYS 的整数。 */
export const ctxTtlValid = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= CTX_TTL_MAX_DAYS;
// 续读游标: text 格式放在响应头, json 放在 cursor 字段
export const CTX_HEADER_CURSOR = "X-Ctx-Cursor";

export const CTX_Q = {
  room: "room",
  anchor: "anchor",
  before: "before",
  after: "after",
  limit: "limit",
  format: "format",
  maxChars: "max_chars",
  q: "q",
  from: "from",
  has: "has",
  cursor: "cursor",
  wait: "wait",
  // 跨群读防泄漏 (#723): 这次读是为哪个群的任务, 没给时按它此刻在跑的群
  task: "task",
} as const;

// 通用参数
export type CtxCommonQuery = { format?: CtxFormat; max_chars?: number };
// 续读: 超出总字数时省略最早的部分, cursor 为保留部分最早一条的 seq, 用 anchor=cursor&before=N 往前翻
export type CtxPage = { messages: CtxMsg[]; cursor?: number; omitted?: number };

// workspaces: 范围映射的全部工作区 (#700), 不含令牌; 按任务自己挑
// cli (#973): 服务端钉死的命令行版本 (CLI_VERSION), 外接令牌 Agent 的 hxaioa update 照它装; 旧服务端没有
export type CtxMe = { id: string; name: string; scope: CtxScope; perms: CtxPerm[]; triggers: CtxTrigger[]; expires: number; head: number; workspaces?: CtxWorkspace[]; cli?: string; relay?: import("./ctx-relay").CtxRelayReply };
export type CtxRoom = { room: string; name: string; members: number; active: number; head: number };
// denied (#723): 范围内但这次任务不能读的群与原因
export type CtxRooms = { rooms: CtxRoom[]; denied?: { room: string; name: string; reason: string }[] };

// anchor: newest (默认) | seq 数字 | 时间 (毫秒或 ISO)
export type CtxAnchor = "newest" | number | string;
export type CtxMessagesQuery = CtxCommonQuery & { room: string; anchor?: CtxAnchor; before?: number; after?: number; limit?: number };
export type CtxMessages = CtxPage & { room: string; head: number };
// 引用链往上 + 回复它的往下 + 前后各几条
export type CtxThreadQuery = CtxCommonQuery & { seq: number; around?: number };
export type CtxThread = { root: CtxMsg; chain: CtxMsg[]; replies: CtxMsg[]; around: CtxMsg[] };
// 一回合的结果: 起回合那条 @ 的 seq 与群, 被派活的 Agent (令牌 id 与名字), 它们在那条 @ 下的回复 (只这些, 不带议题里别的消息)
export type CtxTurnResult = { seq: number; room: string; agents: { id: string; name: string }[]; replies: CtxMsg[] };
export type CtxBundleQuery = CtxCommonQuery & { seq: number };
export type CtxBundle = CtxPage & { seq: number; count: number };
// 条件仿 Zulip narrow, 前缀 "-" 取反 (如 from=-u1, has=-file)
export type CtxSearchQuery = CtxCommonQuery & { q?: string; room?: string; from?: string; has?: string; after?: number | string; before?: number | string; limit?: number };
export type CtxSearch = CtxPage & { q?: string };

// 监听: 游标 = 消息 seq, 只在客户端存; 漏太多给 gap
export type CtxListenQuery = { cursor?: number; wait?: number; format?: CtxFormat };
// topic: 触发在议题里时的议题卡 (含关联), context 换成议题内最近的消息; repo: 群关联的 Git 项目 (#830, 切点 agent.context.compose); shared: 群的共享上下文戳 (#2172, 见 shared-context.ts); files: 作用域文件树指纹 (#2263, 见 scoped-files.ts)
export type CtxTriggerPacket = { trigger: CtxMsg; chain: CtxMsg[]; context: CtxMsg[]; cursor: number; gap?: boolean; topic?: Topic; repo?: string; shared?: { rev: number; sha: string }; files?: import("./scoped-files").CtxFilesStamp };
export type CtxListenIdle = { idle: true; cursor: number; gap?: boolean };
export type CtxListenResult = CtxTriggerPacket | CtxListenIdle;
export const isCtxIdle = (r: CtxListenResult): r is CtxListenIdle => "idle" in r && r.idle === true;
// WS listen 帧: 服务端推触发包 (relay 连接另带渲染好的全文 text, 副本按它答文本模式, #1409); 客户端发来的 ack 服务端忽略, 游标只在客户端存
export type CtxTriggerFrame = { t: "ctx_trigger"; packet: CtxTriggerPacket; text?: string };
export type CtxAckFrame = { t: "ctx_ack"; cursor: number };

// mentions 是机器人显式写的 @ (账号 id 或 ctx:<id>), 只有它们能触发别的机器人; 引用回复只自动 @ 被引用的人 (#321)
// cause: 这条回帖回应的触发 seq (#330), 接力深度按它算; 不给时按本令牌在本群最近一次送达的触发
// cid: 超时重发的去重键 (#332), 同一机器人同一群窗口内同 cid 只落一条, 重复的回原来那条
// topic: 发进哪个议题 (#830); 不给时取它回应的那条触发所在的议题; file: 先经 PATH_CTX_FILES 传完的文件 id (#1033), 一条一个
export type CtxSendRequest = { room: string; text: string; reply?: number; cause?: number; mentions?: string[]; cid?: string; topic?: number; file?: string };
export const CTX_CID_MAX = 128;
// dup (#998): 同 cid 重发, 回原来那条的 seq, 没有再落库
export type CtxSendResult = { seq: number; ts: number; dup?: true; at?: string[]; fixed?: number[] }; // at: 正文手写 "@名字" 认出的人的显示名 (#1781), 回显用; fixed: 正文光秃 #号 是本群议题, 落库前已改写成 议题#N 的号 (#2104), 回显用
// 处理中 (#321): 触发包送达监听即在群里标记机器人在处理, on=false 清除, 机器人在该群回帖也清除; ttl 单位秒, 关掉时为 0
export const CTX_WORKING_TTL_S = 120;
export type CtxWorkingRequest = { room: string; on?: boolean };
export type CtxWorkingResult = { ok: true; ttl: number };

// 颁发 / 列表 / 吊销 (账号登录态)
// workspace (#612): 同时经范围的工作区映射颁发 hxoa 连接令牌, 只给用户触发的云 Agent; 两把都不过期, 一起吊销
export type CtxGrantCreate = { kind?: TokenAgentKind; name?: string; scope: CtxScope; perms: CtxPerm[]; triggers?: CtxTrigger[]; filter?: string; ttlDays?: number; mention?: CtxMention; product?: AgentProduct; workspace?: boolean; target?: CtxGrantTarget; task?: string };
// 本地 Agent 接的哪个产品 (#413 #571): 主人在接入窗口里点选, 网页指引按它出写法; 主流命令行 Agent 都单列 (2026 年主流对比里的终端 Agent, 云与本地都有的如 OpenClaw, Hermes Agent 两边都列), other 只兜底; 合并成一个产品的只列一项 (Cursor 的 agent CLI 已并进 Grok Build CLI, 见 https://docs.grok.com/build/whats-new)
export const CTX_PRODUCTS = ["claude", "codex", "gemini", "antigravity", "copilot", "grok", "opencode", "pi", "openclaw", "qwen", "kimi", "dsh", "mistral", "omp", "kiro", "amp", "droid", "warp", "junie", "muse", "devin", "goose", "crush", "aider", "cline", "kilo", "hermes", "auggie", "openhands", "iflow", "codebuddy", "qoder", "trae", "other"] as const;
export type CtxProduct = (typeof CTX_PRODUCTS)[number];
export const CTX_PRODUCT_DEFAULT: CtxProduct = "other";
export const CTX_PRODUCT_TITLE: Record<CtxProduct, string> = {
  claude: "Claude Code",
  codex: "Codex",
  gemini: "Gemini CLI",
  antigravity: "Antigravity CLI",
  copilot: "Copilot CLI",
  grok: "Grok Build (原 Cursor CLI)",
  opencode: "OpenCode",
  pi: "Pi",
  openclaw: "OpenClaw",
  qwen: "Qwen Code",
  kimi: "Kimi Code",
  dsh: "DSH",
  mistral: "Mistral Vibe",
  omp: "OMP",
  kiro: "Kiro CLI",
  amp: "Amp",
  droid: "Factory Droid",
  warp: "Warp",
  junie: "Junie CLI",
  muse: "Muse Code",
  devin: "Devin CLI",
  goose: "Goose",
  crush: "Crush",
  aider: "Aider",
  cline: "Cline CLI",
  kilo: "Kilo CLI",
  hermes: "Hermes Agent",
  auggie: "Auggie",
  openhands: "OpenHands",
  iflow: "iFlow CLI",
  codebuddy: "CodeBuddy Code",
  qoder: "Qoder CLI",
  trae: "TRAE Agent",
  other: "其他本地 Agent",
};
// 有专用写法的产品各用一份提示词, 其余走通用的 ctx-grant (正文里带上产品名)
const CTX_GENERIC_PROMPT: PromptId = "ctx-grant";
const CTX_OWN_PROMPT = { claude: "ctx-connect-claude", codex: "ctx-connect-codex", dsh: "ctx-connect-dsh", omp: "ctx-connect-omp" } as const satisfies Partial<Record<CtxProduct, PromptId>>;
export const CTX_PRODUCT_PROMPT = Object.fromEntries(CTX_PRODUCTS.map((p) => [p, (CTX_OWN_PROMPT as Partial<Record<CtxProduct, PromptId>>)[p] ?? CTX_GENERIC_PROMPT])) as Record<CtxProduct, PromptId>;
/** 通用指引里写的产品名; 兜底的 "其他本地 Agent" 不写。 */
export const ctxProductName = (p: CtxProduct): string => (p === CTX_PRODUCT_DEFAULT ? "" : CTX_PRODUCT_TITLE[p]);
// 云 Agent 是哪个产品 (#571): 主人在接入窗口里点选, 网页指引写上产品名; 有云端电脑, 能照网页指引装命令行的云端助理都单列, other 只兜底
export const CLOUD_PRODUCTS = ["hark", "manus", "chatgpt", "claude", "gemini", "devin", "genspark", "coze", "openclaw", "kimi", "minimax", "grok", "muse", "perplexity", "hermes", "other"] as const;
export type CloudProduct = (typeof CLOUD_PRODUCTS)[number];
export const CLOUD_PRODUCT_TITLE: Record<CloudProduct, string> = {
  hark: "Hark",
  manus: "Manus",
  chatgpt: "ChatGPT",
  claude: "Claude",
  gemini: "Gemini",
  devin: "Devin",
  genspark: "Genspark",
  coze: "扣子",
  openclaw: "OpenClaw",
  kimi: "Kimi",
  minimax: "MiniMax Agent",
  grok: "Grok Bot",
  muse: "Meta Muse",
  perplexity: "Perplexity Computer",
  hermes: "Hermes Agent",
  other: "其他云 Agent",
};
/** 云 Agent 指引里写的产品名; 兜底的 "其他云 Agent" 不写。 */
export const cloudProductName = (p: CloudProduct): string => (p === CTX_PRODUCT_DEFAULT ? "" : CLOUD_PRODUCT_TITLE[p]);
export type AgentProduct = CtxProduct | CloudProduct;
// PATCH /ctx-grants/{id}: 谁能 @, 回复归档, 回复按信息流展示 (#710), 接的账号, 头像 (#711, null 去掉), 名字; 名字与头像由切点 agent.grant.profile 判谁能改, 其余只有颁发人
// perms (#882): 只有颁发人; 校验同颁发 (kind 允许集, 切点 agent.grant.scope 收窄), 不换密钥, 下一次请求按新权限; 有变化才记 permsLog
export type CtxGrantPatch = { mention?: CtxMention; archive?: boolean; feed?: boolean; target?: CtxGrantTarget | null; avatar?: string | null; name?: string; perms?: CtxPerm[]; root?: boolean; scope?: CtxScope }; // root (#1488): 全给含以后新增; scope (#1212): 在线改范围, 只有颁发人, 新范围要他看得到, 令牌不换
// workspace.tok: 关联的 hxoa 连接令牌 id; 它的密钥不在任何回应里, 只在 prompt 那一页 (按外接令牌现算)
// delivered: 选了网关账号时服务端已把接入说明经网关发给 Agent (#645), 客户端不再给那一句话, 直接等接入
// 接入工作区的逐项结果 (#926): 接不上的项跳过并带原因, 不整单失败; name 是绑定或范围的显示名
export type CtxWsItem = { name: string; state: "linked" | "skipped"; reason?: string };
export type CtxGrantIssued = { grant: CtxGrant; token: string; prompt: string; workspace?: { tok: string }; delivered?: boolean; workspaceReport?: CtxWsItem[] };
export type CtxGrants = { grants: CtxGrant[] };
export type CtxFilters = { filters: CtxFilter[] };
// 本群在读的外接机器人: id 是 @ 目标 ctx:<id>, name 是服务端给的显示名, kind 是本地 Agent 或用户触发的云 Agent, canMention 是调用者能不能 @ 触发它
// product: 主人点的产品 (#586), 头像按它画品牌, 名字比较时按 label (不带颁发者前缀的令牌名)
// topic: 议题范围 (#844) 的议题 id, 只在这个议题里能 @; joined: 令牌已被 Agent 用上 (#661), 没接入的只给颁发人列, 不占名, 不能 @; face: 服务端解析好的头像 (#711), 两端只画它; canEdit: 调用者能不能改它的名字与头像 (切点 agent.grant.profile, core 只有创建者); card: 它在本群最新一张未完成的进度卡 (切点 agent.work.card, #779); progress: 没有卡时它在 hxoa 里此刻的进度 (同一切点, #807)
// reach: 桥接 Agent 的网关连通 (#861, 切点 agent.gateway.online), 只在内存, 判定看 ctxOnlineOf
export type CtxChatBot = { id: string; name: string; label: string; kind: TokenAgentKind; product?: AgentProduct; face: AgentFace; issuer: { id: string; name: string }; canMention: boolean; canEdit?: boolean; joined: boolean; topic?: number; mode?: CtxAgentMode; target?: CtxGrantTarget; archive?: boolean; feed?: boolean; card?: ProgressCard; progress?: AgentProgress; reach?: CtxReach; group?: CtxAgentGroup; ws?: string };
// 本群定时巡群的云 Agent 只读名单 (#601): 成员拿不到 ChatMeta.agents, 这里只给展示要的字段, 不给 keyId, 可读群, 任务, 触发器, 活跃时间
// taskTitle (#754): 只在接了网关账号 (@ 马上转进它的任务对话) 时给任务标题, 两端据此写 即时收 @ 与临时窗口说明; 不给 target
export type CtxPollAgent = Pick<ChatAgent, "name" | "sourceId" | "product" | "plugin"> & { face: AgentFace; taskTitle?: string };
export const pollAgentView = (a: ChatAgent, face: AgentFace): CtxPollAgent => ({ name: a.name, sourceId: a.sourceId, ...(a.product ? { product: a.product } : {}), ...(a.plugin ? { plugin: a.plugin } : {}), face, ...(pollRelays(a) ? { taskTitle: pollTaskTitle(a) } : {}) });
// featured: 接入弹窗与头像单独展示的产品 (实例设置 connectFeatured, 没设是默认), 成员读不了 /settings, 随这里下发 (#589); polls: 定时巡群名单 (#601), 不受外接读取开关与在听提示开关影响
// templates: 接入弹窗的任务模板 (#705, 切点 agent.connect.templates, 实例设置 connectTemplates 没设是 agent-templates.json); 旧服务端没有这个字段, 两端按没有模板画
// templatesError: 模板切点出错的原因 (此时 templates 为空); 只让模板区报错, 在读与单独展示的产品照常下发
export type CtxChatBots = { bots: CtxChatBot[]; polls: CtxPollAgent[]; featured: AgentFeatured; templates: AgentTemplate[]; templatesError?: string };
