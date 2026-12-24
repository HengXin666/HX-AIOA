// 内置切点登记表 (#578, 设计 docs/design/aop.md 第 3.1 节): 每个切点写明运行端, 主体账号, 入参与结果契约, 默认 core: 切面
// 本表从议题 (#830) 起登记; 服务端链由 server/src/ctx/grant-points.ts 的 run 按插件 id 排, 插件在 aspects 里按同名切点挂切面
export type AopField = "ctx" | "list" | "scalar" | "trail";
export type AopFieldDef = { type: string; kind: AopField };
export type AopSubject = "sender" | "recipient" | "issuer" | "viewer" | "resource-owner" | "deploy";
export type AopPointDef = {
  run: "server" | "client" | "both";
  sync: boolean;
  subject: AopSubject;
  input: Record<string, AopFieldDef>;
  output: Record<string, AopFieldDef>;
  // 默认实现 (最里层的 core: 切面) 与它的出处
  core: string;
  issue: string;
};

const ctx = (type: string): AopFieldDef => ({ type, kind: "ctx" });
const list = (type: string): AopFieldDef => ({ type, kind: "list" });
const scalar = (type: string): AopFieldDef => ({ type, kind: "scalar" });

export const AOP_POINTS = {
  // Agent 被 @ 时触发包的前文放什么: 在议题里给议题卡与议题内最近 count 条, 在群流里给群流前 count 条; repo 是群关联的 Git 项目
  "agent.context.compose": {
    run: "server",
    sync: false,
    subject: "issuer",
    input: { grant: ctx("CtxGrant"), room: ctx("string"), seq: ctx("number"), topic: ctx("Topic?"), repo: ctx("string?"), count: scalar("number") },
    output: { context: list("Envelope[]"), topic: scalar("Topic?"), repo: scalar("string?") },
    core: "core:topic-context (server/src/topic/points.ts)",
    issue: "#830",
  },
  // 开议题时从群流收哪些消息: 默认起点与默认勾选
  "topic.anchor.collect": {
    run: "server",
    sync: false,
    subject: "sender",
    input: { room: ctx("string"), by: ctx("string"), msgs: ctx("TopicCandidate[]"), anchor: scalar("number?"), quote: scalar("number?"), seqs: list("number[]?") },
    output: { anchor: scalar("number"), seqs: list("number[]") },
    core: "core:topic-anchor (protocol topicAnchor)",
    issue: "#830",
  },
  // 结议题时发回群流的结论消息长什么样
  "topic.conclusion.card": {
    run: "server",
    sync: false,
    subject: "sender",
    input: { topic: ctx("Topic"), conclusion: ctx("string"), by: ctx("string") },
    output: { title: scalar("string"), text: scalar("string"), refs: list("number[]") },
    core: "core:topic-conclusion (protocol topicConclusion)",
    issue: "#830",
  },
  // 议题列表的排序与筛选 (人与外接令牌同一套)
  "topic.list.order": {
    run: "server",
    sync: false,
    subject: "viewer",
    input: { room: ctx("string"), viewer: ctx("string"), all: ctx("boolean"), topics: list("Topic[]") },
    output: { topics: list("Topic[]") },
    core: "core:topic-order (protocol topicOrder)",
    issue: "#830",
  },
  // 群 / 项目继承的 Git 仓库 (#845): place 是群所在位置 (项目层时 channel 为空); core: 不给 (内核不点名插件), hxoa 插件按映射 (群 > 域 > 项目) 给 GitHub 远端
  "repo.inherit": {
    run: "server",
    sync: false,
    subject: "resource-owner",
    input: { place: ctx("MappingPlace") },
    output: { repo: scalar("RepoRef?") },
    core: "core:repo-none (server/src/repo/points.ts)",
    issue: "#845",
  },
  // 用户工作流 (#819) 的行为: 关键词触发怎么匹配, 判断怎么选出口, 等我确认的卡与谁能放行, 发到群发什么, 节点库有哪些种类; core: 都在 server/src/workflow/flow-points.ts
  "workflow.trigger.match": {
    run: "server",
    sync: false,
    subject: "sender",
    input: { flow: ctx("Flow"), channel: ctx("string"), seq: ctx("number"), by: ctx("string"), text: ctx("string") },
    output: { hit: scalar("boolean") },
    core: "core:keyword-includes (protocol flowKeywordHit)",
    issue: "#819",
  },
  "workflow.judge.exit": {
    run: "server",
    sync: false,
    subject: "resource-owner",
    input: { run: ctx("FlowRun"), node: ctx("string"), spec: ctx("FlowSpec"), input: ctx("string") },
    output: { exit: scalar("string") },
    core: "core:judge-last-word (protocol judgeExit)",
    issue: "#819",
  },
  "workflow.confirm.card": {
    run: "server",
    sync: false,
    subject: "resource-owner",
    input: { run: ctx("FlowRun"), flow: ctx("Flow"), node: ctx("string"), confirm: ctx("FlowConfirm") },
    output: { seq: scalar("number?") },
    core: "core:confirm-card (server/src/workflow/flow-points.ts)",
    issue: "#819",
  },
  "workflow.confirm.answer": {
    run: "server",
    sync: false,
    subject: "sender",
    input: { run: ctx("FlowRun"), flow: ctx("Flow"), by: ctx("string"), act: ctx("FlowRunAct") },
    output: { allowed: scalar("boolean"), reason: scalar("string?") },
    core: "core:owner-only (server/src/workflow/flow-points.ts)",
    issue: "#819",
  },
  "workflow.post.send": {
    run: "server",
    sync: false,
    subject: "resource-owner",
    input: { run: ctx("FlowRun"), flow: ctx("Flow"), node: ctx("string"), text: ctx("string") },
    output: { seq: scalar("number?") },
    core: "core:post-as-flow (server/src/workflow/flow-points.ts)",
    issue: "#819",
  },
  "workflow.node.kinds": {
    run: "server",
    sync: false,
    subject: "viewer",
    input: { uid: ctx("string"), channel: ctx("string"), kinds: list("FlowKindInfo[]") },
    output: { kinds: list("FlowKindInfo[]") },
    core: "core:palette (protocol flowPalette)",
    issue: "#819",
  },
  // 云 Agent 自助接入与交接包 (#877): 注册放不放行与子令牌的范围权限, 分组规则, 交接包怎么存, 拼进接入语的正文; core: 在 server/src/ctx/register.ts
  "agent.register.allow": {
    run: "server",
    sync: false,
    subject: "issuer",
    input: { parent: ctx("CtxGrant"), req: ctx("CtxRegisterReq"), now: ctx("number") },
    output: { allow: scalar("boolean"), reason: scalar("string?"), scope: scalar("CtxScope"), perms: list("CtxPerm[]"), mention: scalar("CtxMention?") },
    core: "core:register-within-parent (server/src/ctx/register.ts)",
    issue: "#877",
  },
  "agent.register.group": {
    run: "server",
    sync: false,
    subject: "issuer",
    input: { parent: ctx("CtxGrant"), req: ctx("CtxRegisterReq") },
    output: { group: scalar("CtxAgentGroup") },
    core: "core:self-reported-group (server/src/ctx/register.ts)",
    issue: "#877",
  },
  // 自助接入后在目标群的那一句 (#892 盲审): 插件可改文案 (text) 或静默 (skip); core 为协议 registerNoticeText, 以子 Agent 身份发, 不响铃
  "agent.register.notice": {
    run: "server",
    sync: false,
    subject: "issuer",
    input: { parent: ctx("CtxGrant"), child: ctx("CtxGrant"), group: ctx("CtxAgentGroup"), room: ctx("string") },
    output: { text: scalar("string?"), skip: scalar("boolean?") },
    core: "core:register-notice-text (server/src/ctx/register.ts)",
    issue: "#877",
  },
  "agent.handoff.save": {
    run: "server",
    sync: false,
    subject: "issuer",
    input: { grant: ctx("CtxGrant"), patch: ctx("CtxHandoffPatch"), now: ctx("number") },
    output: { handoff: scalar("CtxHandoff") },
    core: "core:merge-into-agent-memory (server/src/ctx/register.ts)",
    issue: "#877",
  },
  "agent.handoff.inject": {
    run: "server",
    sync: false,
    subject: "issuer",
    input: { grant: ctx("CtxGrant"), handoff: ctx("CtxHandoff?"), cause: ctx("HandoffCause") },
    output: { text: scalar("string") },
    core: "core:prompt-agent-handoff (server/src/ctx/register.ts)",
    issue: "#877",
  },
  // 工作区知识库 (#953, docs/design/workspace-knowledge.md): 来源列表与检索; core: 在 server/src/ctx/kb.ts, 第一切片只有 AIOA 侧 topic / handoff
  "ws.knowledge.sources": {
    run: "server",
    sync: false,
    subject: "issuer",
    input: { grant: ctx("CtxGrant") },
    output: { sources: list("KbSourceInfo[]") },
    core: "core:kb-builtin-sources (server/src/ctx/kb.ts)",
    issue: "#953",
  },
  "ws.knowledge.search": {
    run: "server",
    sync: false,
    subject: "issuer",
    input: { grant: ctx("CtxGrant"), q: ctx("string"), sources: ctx("string[]"), rooms: ctx("string[]"), limit: scalar("number") },
    // repoOffline (#970): 机器侧来源的机器都连不上, hxoa 插件给
    output: { hits: list("KbHit[]"), repoOffline: scalar("boolean") },
    core: "core:kb-search-topics-handoff (server/src/ctx/kb.ts)",
    issue: "#953",
  },
  "ws.knowledge.cite": {
    run: "server",
    sync: false,
    subject: "issuer",
    input: { grant: ctx("CtxGrant"), room: ctx("string"), cites: ctx("KbCite[]") },
    output: { refs: list("KbRef[]") },
    core: "core:kb-cite-same-room-topic (server/src/ctx/kb.ts)",
    issue: "#953",
  },
  // 云 Agent 额度预警与同组切换 (#894): 越过预警线时群里那一行 (每次越线一次); 用完时切给谁与那一行; core: 在 server/src/ctx/quota-watch.ts
  "agent.quota.low": {
    run: "server",
    sync: false,
    subject: "issuer",
    input: { grant: ctx("CtxGrant"), room: ctx("string"), meter: ctx("CloudQuotaMeter"), percent: ctx("number"), threshold: ctx("number") },
    output: { text: scalar("string?"), skip: scalar("boolean?") },
    core: "core:quota-low-line (server/src/ctx/quota-watch.ts, 协议 quotaLowText)",
    issue: "#894",
  },
  "agent.quota.switch": {
    run: "server",
    sync: false,
    subject: "issuer",
    input: { grant: ctx("CtxGrant"), room: ctx("string"), cause: ctx("QuotaCause"), task: ctx("string"), candidates: list("QuotaCandidate[]") },
    output: { to: scalar("string?"), text: scalar("string?"), skip: scalar("boolean?") },
    core: "core:pick-most-left-in-group (server/src/ctx/quota-watch.ts, 协议 quotaPick / quotaSwitchText / quotaStuckText)",
    issue: "#894",
  },
  // CLI 派活失败 (#998 片2): 按原因 (无额度 / 网络 / 502 / 未确认) 定重试同一个, 换给谁, 还是放弃; core: 在 cli/src/ctx-failover.mjs
  "agent.dispatch.fail": {
    run: "client",
    sync: false,
    subject: "issuer",
    input: { agent: ctx("CtxDispatchAgent"), cause: ctx("DispatchFailCause"), attempt: ctx("number"), candidates: list("QuotaCandidate[]") },
    output: { retry: scalar("boolean?"), to: scalar("string?"), skip: scalar("boolean?") },
    core: "core:retry-then-next-in-group (cli/src/ctx-failover.mjs, 协议 quotaPick)",
    issue: "#998",
  },
  // 消息表情反应 (#999 片1): 贴或取消前过一遍, 可换表情或拦下; user 是贴的人 (账号或 Agent 来源); core: 在 server/src/reactions.ts
  "message.reaction.set": {
    run: "server",
    sync: false,
    subject: "sender",
    input: { room: ctx("string"), seq: ctx("number"), user: ctx("ReactionUser"), emoji: scalar("string"), on: ctx("boolean") },
    output: { skip: scalar("boolean?"), emoji: scalar("string?") },
    core: "core:reaction-pass (server/src/reactions.ts, 协议 applyReaction)",
    issue: "#999",
  },
  // 外接令牌传文件 (#1033 片3): 登记前过一遍, 可拦下 (reason 是给 Agent 看的原因); 判 send 权限与群在范围里在接口边界; core: 在 server/src/files/api.ts
  "agent.file.upload": {
    run: "server",
    sync: false,
    subject: "sender",
    input: { grant: ctx("CtxGrant"), room: ctx("string"), name: scalar("string"), size: scalar("number"), mime: scalar("string") },
    output: { skip: scalar("boolean?"), reason: scalar("string?") },
    core: "core:file-upload-pass (server/src/files/api.ts)",
    issue: "#1033",
  },
  // 外接令牌取文件 (#1047): 换短时地址前过一遍, 可拦下 (reason 是给 Agent 看的原因); 判 read 权限与群读得到在接口边界; seq 是带这个文件的消息; core: 在 server/src/files/api.ts
  "agent.file.read": {
    run: "server",
    sync: false,
    subject: "viewer",
    input: { grant: ctx("CtxGrant"), room: ctx("string"), file: ctx("FileRef"), seq: scalar("number?") },
    output: { skip: scalar("boolean?"), reason: scalar("string?") },
    core: "core:file-read-pass (server/src/files/api.ts)",
    issue: "#1047",
  },
  // 投票发起 (#1033 片8): 发进群前过一遍, 可改问题与选项或拦下; user 是发起人 (Agent 来源); core: 在 server/src/polls.ts
  "message.poll.create": {
    run: "server",
    sync: false,
    subject: "sender",
    input: { room: ctx("string"), user: ctx("ReactionUser"), question: scalar("string"), options: list("string[]"), multi: scalar("boolean") },
    output: { skip: scalar("boolean?"), question: scalar("string?"), options: list("string[]?"), multi: scalar("boolean?") },
    core: "core:poll-create-pass (server/src/polls.ts, 协议 parsePollCreate)",
    issue: "#1033",
  },
  // 投票 (#1033 片8): 记票前过一遍, 可改选项或拦下; choices 是选项下标, 空为撤回; core: 在 server/src/polls.ts
  "message.poll.cast": {
    run: "server",
    sync: false,
    subject: "sender",
    input: { room: ctx("string"), seq: ctx("number"), user: ctx("ReactionUser"), choices: list("number[]") },
    output: { skip: scalar("boolean?"), choices: list("number[]?") },
    core: "core:poll-cast-pass (server/src/polls.ts, 协议 applyVote)",
    issue: "#1033",
  },
  // 消息编辑 (#1033 片6): 改正文前过一遍; editor 是改的人 (账号或 Agent 来源), author 是 core 判的 "这条是他发的", allow 为假时 403, text 可换正文; core: 在 server/src/edit.ts
  "message.edit": {
    run: "server",
    sync: false,
    subject: "sender",
    input: { room: ctx("string"), seq: ctx("number"), editor: ctx("string"), author: ctx("boolean"), old: ctx("string"), text: scalar("string") },
    output: { allow: scalar("boolean"), text: scalar("string?") },
    core: "core:edit-own (server/src/edit.ts, 只放行作者)",
    issue: "#1033",
  },
  // 群内消息置顶 (#1033 片7): 谁能置顶 / 取消; role 是置顶人在群里的身份 (外接令牌按颁发人), via 是账号 / key / 外接令牌; core: 群主与管理员可以, 外接令牌还要 send
  "msg.pin.allow": {
    run: "server",
    sync: false,
    subject: "sender",
    input: { room: ctx("string"), seq: ctx("number"), actor: ctx("MsgPinUser"), role: ctx("RoomRole?"), via: ctx("MsgPinVia"), perms: list("string[]"), on: ctx("boolean") },
    output: { allow: scalar("boolean"), reason: scalar("string?") },
    core: "core:pin-by-admin (server/src/msg-pin/points.ts)",
    issue: "#1033",
  },
  // 列出群里置顶的消息: viewer 是看的人 (账号 id 或 ctx:<令牌 id>), 空串是推给全群的 msg_pins 帧; core: 原样给, 插件可过滤或重排
  "msg.pin.list": {
    run: "server",
    sync: false,
    subject: "viewer",
    input: { room: ctx("string"), viewer: ctx("string"), pins: list("MsgPin[]") },
    output: { pins: list("MsgPin[]") },
    core: "core:pin-list-pass (server/src/msg-pin/points.ts)",
    issue: "#1033",
  },
  // 群推送机器人发一条 (#718): bot 是机器人, chat 是它绑定的群, payload 是解析好的请求体; core: 校验字段后转成群消息走默认推送路由, 插件可改正文, 改路由或短路
  "bot.send": {
    run: "server",
    sync: false,
    subject: "issuer",
    input: { bot: ctx("SourceInfo"), chat: ctx("string"), payload: scalar("PushBotPayload") },
    output: { id: scalar("string"), seq: scalar("number?") },
    core: "core:push-bot-send (server/src/push-bot/points.ts)",
    issue: "#718",
  },
  // 全局消息流订阅 (#1033 片1): 外接令牌开流时过一遍, 可收窄过滤或拒绝; core: 指定的群都要在令牌可读范围内, 否则拒绝 (不越 scope); 可见性仍由服务端先判, 切面放不宽
  "ctx.stream.subscribe": {
    run: "server",
    sync: false,
    subject: "issuer",
    input: { grant: ctx("CtxGrant"), filter: scalar("CtxStreamFilter"), rooms: ctx("string[]"), via: ctx("\"ws\" | \"poll\"") },
    output: { filter: scalar("CtxStreamFilter"), deny: scalar("string?") },
    core: "core:stream-scope (server/src/ctx/stream.ts)",
    issue: "#1033",
  },
  // 全局消息流每条送不送 (#1033 片1): 已过令牌可见性 (范围, 议题, 过滤器) 的消息才进来; core: 按订阅条件判 (协议 ctxStreamMatches), 切面可改事件或拦下
  "ctx.stream.match": {
    run: "server",
    sync: false,
    subject: "issuer",
    input: { grant: ctx("CtxGrant"), filter: ctx("CtxStreamFilter"), event: scalar("CtxStreamEvent") },
    output: { deliver: scalar("boolean"), event: scalar("CtxStreamEvent?") },
    core: "core:stream-match (protocol ctxStreamMatches)",
    issue: "#1033",
  },
  // 操作状态帧送不送 (#1053): 桥接派活状态迁移 (forwarded / switching / delivered / done / failed) 推给能读那个群的流订阅, 只在内存不落库; core: 按订阅条件判 (协议 ctxOpMatches), 切面可改帧 (换说法, 补额度) 或拦下
  "ctx.stream.op": {
    run: "server",
    sync: false,
    subject: "issuer",
    input: { grant: ctx("CtxGrant"), filter: ctx("CtxStreamFilter"), op: scalar("CtxOpState") },
    output: { deliver: scalar("boolean"), op: scalar("CtxOpState?") },
    core: "core:stream-op (protocol ctxOpMatches)",
    issue: "#1053",
  },
  // 直连 ask 回复到帧送不送 (#1169): 网关回调或跟进落定时推给发起这次 ask 的令牌的流订阅, 只在内存不落库; core: 同一颁发人, 有 dispatch, 是发起的令牌 (DO 重启后记不得发起者时同一颁发人有 dispatch 的都给), 订阅条件按协议 ctxAskMatches; 切面可改帧或拦下
  "ctx.stream.ask": {
    run: "server",
    sync: false,
    subject: "issuer",
    input: { grant: ctx("CtxGrant"), filter: ctx("CtxStreamFilter"), uid: ctx("string"), origin: ctx("string?"), reply: scalar("CtxAskReply") },
    output: { deliver: scalar("boolean"), reply: scalar("CtxAskReply?") },
    core: "core:stream-ask (server/src/ctx/stream.ts, protocol ctxAskMatches)",
    issue: "#1169",
  },
  // 网关投 run.failed (#1055): 收下后转上游失败; core: 原因映成派活状态 reason (upstream_unreachable network, 原话带 hark_forbidden / 403 时 ip; quota_limit no_quota, auth auth, other send_fail) 与回合卡那一行 (协议 cloudRunFailOf), 切面可改说法或原因
  "cloud-agent.run.fail": {
    run: "server",
    sync: false,
    subject: "issuer",
    input: { uid: ctx("string"), gateway: ctx("string"), replyTo: ctx("string"), reason: ctx("CloudRunFailReason"), error: ctx("string"), quota: ctx("CtxOpQuota?") },
    output: { reason: scalar("CtxOpReason"), text: scalar("string") },
    core: "core:run-fail (protocol cloudRunFailOf)",
    issue: "#1055",
  },
  // 任务看板读 (#1062): 外接令牌读颁发人的看板, items 是各派活方的活; core: 原样给 (要 read 权限, 服务端先判), 插件可过滤或改写
  "todo.board.read": {
    run: "server",
    sync: false,
    subject: "issuer",
    input: { grant: ctx("CtxGrant"), items: list("BoardItem[]") },
    output: { items: list("BoardItem[]") },
    core: "core:board-pass (server/src/ctx/board.ts)",
    issue: "#1062",
  },
  // 任务看板写 (#1062): 外接令牌写自己那组, inputs 已盖上派活方与行前缀; core: 原样写 (要 send 权限, 不给删), 插件可改入参或 deny 拦下
  "todo.board.write": {
    run: "server",
    sync: false,
    subject: "issuer",
    input: { grant: ctx("CtxGrant"), inputs: list("TodoInput[]") },
    output: { inputs: list("TodoInput[]"), deny: scalar("string?") },
    core: "core:board-own-group (server/src/ctx/board.ts)",
    issue: "#1062",
  },
  // 外接令牌读 CF 计量 (#1106): 当天 (prev 为前一天) 的全账号用量与 Hub 的 SQL 计量; core: 颁发人账号还在 (能登录读 /cf/sql 的人) 就现取 (用量 10 分钟缓存), 插件可 deny 拦下或删减明细
  "agent.cf.read": {
    run: "server",
    sync: false,
    subject: "issuer",
    input: { grant: ctx("CtxGrant"), prev: scalar("boolean"), now: scalar("number") },
    output: { report: ctx("CtxCfReport?"), deny: scalar("string?") },
    core: "core:cf-issuer-read (server/src/ctx/cf.ts)",
    issue: "#1106",
  },
  // 按群调度统计 (#1159): 近 3 天群里 @ 网关 Agent 的派活, 完成, 失败, 超时, 在跑; core: 一条只走两个部分索引的 SQL 读时算, 插件可改口径或加列 (出口再按看的人收窄群)
  "dispatch.stats.read": {
    run: "server",
    sync: false,
    subject: "viewer",
    input: { uid: ctx("string"), since: scalar("number"), now: scalar("number") },
    output: { since: scalar("number"), now: scalar("number"), windowMs: scalar("number"), rooms: list("DispatchStatsRoom[]") },
    core: "core:bridge-window (server/src/ctx/dispatch-stats.ts)",
    issue: "#1159",
  },
  // 插件通用动作 (#1170): 调用方 (主人, 子号, 云 Agent 或外部接入 key) 执行已启用插件清单 actions 里的一条; uid 是调用者所属账号, args 是入参
  // core: 映射到插件自己的路由 (call) 就按方法与路径代调 (只放行插件自己登记的路由, 权限照路由的 need), 否则调服务端插件代码 actions; 插件可改入参, 改结果或短路
  "plugin.action.run": {
    run: "server",
    sync: false,
    subject: "issuer",
    input: { uid: ctx("string"), plugin: ctx("string"), action: ctx("string"), write: ctx("boolean"), args: scalar("Record<string, unknown>") },
    output: { status: scalar("number"), body: scalar("unknown") },
    core: "core:plugin-action-route (server/src/plugins/api-actions.ts)",
    issue: "#1170",
  },
} as const satisfies Record<string, AopPointDef>;
export type AopPointId = keyof typeof AOP_POINTS;
export const AOP_POINT_IDS = Object.keys(AOP_POINTS) as AopPointId[];
