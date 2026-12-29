// 切点契约登记表的一段 (#578 #1168): 外接令牌颁发 / 吊销 / 接入, 云 Agent 会话, 头像与工作区; 由 aop.ts 合并成 AOP_POINTS
import { ctx, list, scalar, REACH_DEPLOY, REACH_ROOM, type AopPointDef } from "./aop-def";

export const AOP_POINTS_GRANT = {
  // 按产品选 Agent 适配器 (#1167): 产品间不同的行为 (会话走法, 权限收紧, 指南, messageId 前缀, IP 被拦, 进度卡来源) 都在适配器里; 插件认领自己的产品或包住已有实现
  "agent.adapter.resolve": {
    run: "server",
    sync: false,
    subject: "deploy",
    reach: REACH_DEPLOY,
    input: { product: ctx("AgentProduct?") },
    output: { adapter: scalar("AgentAdapter") },
    core: "core:builtin-adapters (server/src/ctx/grant-points.ts adapterFor, 协议 agent-adapters.ts agentAdapterOf: HarkAgentAdapter, 其余 BaseAgentAdapter)",
    issue: "#1167",
  },
  // 颁发前收窄权限 (#635): 只在自己对话里接活的产品只留读与发, 接了网关账号的只留读; 插件可放宽或再收紧
  "agent.grant.scope": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "uid", reach: REACH_DEPLOY,
    input: { uid: ctx("string"), kind: ctx("TokenAgentKind"), product: ctx("AgentProduct?"), perms: list("CtxPerm[]"), mention: scalar("CtxMention?"), workspace: ctx("boolean"), target: ctx("CtxGrantTarget?") },
    output: { perms: list("CtxPerm[]"), mention: scalar("CtxMention?") },
    core: "core:adapter-scope (server/src/ctx/grant-points.ts grantScope, 调 agent.adapter.resolve 取的适配器 grantScope)",
    issue: "#635",
  },
  // 颁发外接令牌 (#612 P7): workspace 为真时同时接入工作区 (hxoa 插件改 req 与 workspace 后交给下一层)
  "agent.grant.issue": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "uid", reach: REACH_DEPLOY,
    input: { uid: ctx("string"), req: scalar("GrantReq"), minted: ctx("Minted"), now: ctx("number"), workspace: scalar("boolean") },
    output: { grant: scalar("CtxGrant"), token: scalar("string"), workspace: scalar("{ tok: string }?"), workspaceReport: list("CtxWsItem[]?") },
    core: "core:store-add (server/src/ctx/grant-points.ts issueGrant, ctx/store.ts)",
    issue: "#612",
  },
  // 吊销的唯一入口 (令牌页, Agent 自己结束, 每天清理, 群信息工作区段): pending 是关联的代码权限没收回成
  "agent.grant.revoke": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_DEPLOY,
    input: { grant: ctx("CtxGrant"), cause: ctx("GrantCause") },
    output: { revoked: scalar("boolean"), pending: scalar("boolean?") },
    core: "core:store-revoke (server/src/ctx/grant-points.ts revokeGrant)",
    issue: "#612",
  },
  // 网页指引里 ctx 登录之后还要给的登录段 (如 hxoa), 按外接令牌明文现算, 不落库; vars 给代发接入说明的模板变量
  "agent.grant.login": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_DEPLOY,
    input: { grant: ctx("CtxGrant"), token: ctx("string") },
    output: { logins: list("string[]"), vars: scalar("Record<string, string>?") },
    core: "core:no-login (server/src/ctx/grant-points.ts grantLogins)",
    issue: "#612",
  },
  // 接入链接 (agent-setup 页) 被读取 (#653): client 是读取方的 User-Agent; 结果是第一次读取时间
  "agent.grant.open": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_DEPLOY,
    input: { grant: ctx("CtxGrant"), client: ctx("string | null"), now: ctx("number") },
    output: { opened: scalar("number?") },
    core: "core:first-open (server/src/ctx/grant-points.ts grantOpen)",
    issue: "#653",
  },
  // 接入说明页的响应 (#657): title / text 缺省表示凭据无效; accept 是请求的 Accept 头
  "agent.setup.page": {
    run: "server",
    sync: false,
    subject: "deploy",
    reach: REACH_DEPLOY,
    input: { title: scalar("string?"), text: scalar("string?"), accept: ctx("string | null") },
    output: { status: scalar("number"), type: scalar("string"), body: scalar("string") },
    core: "core:markdown-page (server/src/ctx/grant-points.ts setupPage)",
    issue: "#657",
  },
  // Agent 模式 (#672): 只读 / 桥接 / 读写; 两端右栏, 候选与临时对话的标签, 能不能被 @ 都按它
  "agent.grant.mode": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_DEPLOY,
    input: { grant: ctx("CtxGrant") },
    output: { mode: scalar("CtxAgentMode") },
    core: "core:mode-by-connect (server/src/ctx/grant-points.ts grantMode, 协议 ctxAgentMode)",
    issue: "#672",
  },
  // 谁能改接入 Agent 的名字与头像: by 是操作人; 结果随在读名单的 canEdit 下发
  "agent.grant.profile": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_DEPLOY,
    input: { grant: ctx("CtxGrant"), by: ctx("string") },
    output: { editable: scalar("boolean") },
    core: "core:issuer-edits (server/src/ctx/grant-points.ts grantProfile)",
    issue: "#711",
  },
  // 在线重配 (#1212): 颁发人改已接入令牌的范围或权限; 调用方已确认 by 是颁发人本人的登录会话
  "agent.grant.reconfigure": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_DEPLOY,
    input: { grant: ctx("CtxGrant"), by: ctx("string"), scope: ctx("CtxScope?"), perms: ctx("CtxPerm[]?") },
    output: { allow: scalar("boolean"), reason: scalar("string?") },
    core: "core:issuer-sees-scope (server/src/ctx/grant-points.ts grantReconfigure)",
    issue: "#1212",
  },
  // 接入 Agent 的头像 (#711): 本群在读的外接令牌与定时巡群各过一次, 两端只画它; grant / sourceId 告诉切面是哪个
  "agent.face": {
    run: "server",
    sync: false,
    subject: "viewer",
    subjectAt: "grant.uid", reach: REACH_DEPLOY,
    input: { avatar: scalar("string?"), seed: scalar("string?"), product: scalar("AgentProduct?"), family: ctx("AgentFamily"), featured: ctx("AgentFeatured"), grant: ctx("CtxGrant?"), sourceId: ctx("string?") },
    output: { avatar: scalar("string?"), seed: scalar("string?"), product: scalar("AgentProduct?"), shown: scalar("AvatarShown?") },
    core: "core:agent-face (server/src/ctx/grant-points.ts resolveFace, 协议 agentFace, 再经 avatar.resolve 补 shown)",
    issue: "#711",
  },
  // 第一次接入时生成头像: seed 存进令牌, avatar 是现成的图 id; 都不给就不生成
  "agent.face.generate": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_DEPLOY,
    input: { grant: ctx("CtxGrant"), now: ctx("number") },
    output: { seed: scalar("string?"), avatar: scalar("string?") },
    core: "core:anime-seed (server/src/ctx/grant-points.ts generateFace, 协议 animeSeedOf)",
    issue: "#711",
  },
  // 云 Agent 会话派活 (#612 P12): by 是操作人, base 是 AIOA 地址, version 是初始化提示当前版本
  "agent.session.dispatch": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_DEPLOY,
    input: { grant: ctx("CtxGrant"), by: ctx("string"), text: scalar("string"), mode: scalar("\"continue\" | \"reset\""), target: scalar("SessionTarget?"), base: ctx("string"), version: ctx("number"), now: ctx("number") },
    output: { step: scalar("SessionStep"), session: scalar("AgentSession"), messageId: scalar("string?"), manual: scalar("ManualPaste?") },
    core: "core:no-session-409 (server/src/ctx/grant-points.ts dispatchSession)",
    issue: "#612",
  },
  // 云 Agent 会话重置 (#612 P12)
  "agent.session.reset": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_DEPLOY,
    input: { grant: ctx("CtxGrant"), by: ctx("string"), base: ctx("string"), version: ctx("number"), now: ctx("number") },
    output: { session: scalar("AgentSession"), manual: scalar("ManualPaste?") },
    core: "core:no-session-409 (server/src/ctx/grant-points.ts resetAgentSession)",
    issue: "#612",
  },
  // 发到云 Agent 网关: uid 是颁发人; 有 projectId 发到那个对话, 只有 accountId 先新开对话 (标题 title); media 是随消息带的图片 (#691)
  // bridge (#1360): 群里 @ 的桥接转发, 状态已在 ctx_bridge, 网关插件不再另记发送
  "agent.session.send": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "uid", reach: REACH_DEPLOY,
    input: { uid: ctx("string"), gateway: ctx("string"), agentId: ctx("string"), accountId: scalar("string?"), projectId: scalar("string?"), title: scalar("string"), text: scalar("string"), media: list("CloudAgentSendMedia[]?"), bridge: scalar("boolean?") },
    output: { accountId: scalar("string?"), projectId: scalar("string?"), messageId: scalar("string?") },
    core: "core:no-gateway-409 (server/src/ctx/grant-points.ts sendSession)",
    issue: "#612",
  },
  // 第一次给网关接入的云 Agent 派活: 它在颁发人哪个网关的哪个 Agent 上
  "agent.session.target": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_DEPLOY,
    input: { grant: ctx("CtxGrant") },
    output: { target: scalar("SessionTarget?") },
    core: "core:grant-target (server/src/ctx/grant-points.ts sessionTarget)",
    issue: "#640",
  },
  // 接入弹窗的任务模板 (#705): uid 是打开弹窗的人, templates 是实例设置或仓库自带的清单; 插件可按群或按人增删改
  "agent.connect.templates": {
    run: "server",
    sync: false,
    subject: "viewer",
    subjectAt: "uid", reach: REACH_ROOM,
    input: { uid: ctx("string"), channel: ctx("string"), templates: list("AgentTemplate[]") },
    output: { templates: list("AgentTemplate[]") },
    core: "core:templates-pass (server/src/ctx/grant-points.ts connectTemplates)",
    issue: "#705",
  },
  // 自动接入 (#645 #693): 把整段接入语 (prompt) 发给选的网关账号; grant 是外接令牌, key 是定时巡群的群密钥所在
  "agent.connect.deliver": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "uid", reach: REACH_DEPLOY,
    input: { uid: ctx("string"), name: scalar("string"), target: ctx("CtxGrantTarget"), prompt: scalar("string"), grant: ctx("CtxGrant?"), key: ctx("{ channel: string; keyId: string }?") },
    output: { accountId: scalar("string?"), projectId: scalar("string?") },
    core: "core:send-to-new-session (server/src/ctx/grant-points.ts deliverConnect, 经 agent.session.send)",
    issue: "#693",
  },
  // 桥接 Agent 重置 (#811): core 换令牌, 同一网关账号新开对话重发接入语, 送到才落库
  "agent.bridge.reset": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_DEPLOY,
    input: { grant: ctx("CtxGrant"), by: ctx("string"), base: ctx("string"), now: ctx("number") },
    output: { grant: scalar("CtxGrant") },
    core: "core:bridge-reset (server/src/ctx/grants-api.ts)",
    issue: "#811",
  },
  // 桥接调度 (#723): busy 是占着坑位的群, queue 是排队的群, slots 是坑位数; 不放行就排队
  // nudge (#2350 P4): Agent 发的 @ 才有, 它在本群这一回合的状态 (turnStateOf); 结果 held 有值是拦下不转发, 值是当场回给发 @ 的 Agent 的状态行
  "agent.bridge.admit": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_ROOM,
    input: { grant: ctx("CtxGrant"), channel: ctx("string"), busy: ctx("string[]"), queue: ctx("string[]"), slots: ctx("number"), nudge: ctx("NudgeFacts?") },
    output: { admit: scalar("boolean"), held: scalar("string?") },
    core: "core:slots-fifo (server/src/ctx/grant-points.ts bridgeAdmit, 协议 bridgeAdmitCore: Agent 催在忙的拦下)",
    issue: "#723",
  },
  // 注入 Agent 上下文的工作区 (#700): channel 定位群, token 是外接令牌明文, mint 时补发连接令牌
  "workspace.context": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_ROOM,
    input: { grant: ctx("CtxGrant?"), channel: ctx("string?"), token: ctx("string?"), mint: ctx("boolean?") },
    output: { list: list("WsContext[]") },
    core: "core:none (server/src/ctx/grant-points.ts workspaceContext)",
    issue: "#700",
  },
  // 外接令牌列出它能用的工作区 (#749, GET /ctx/workspaces): prompt 是要带连接提示词的那项
  "agent.workspaces": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_DEPLOY,
    input: { grant: ctx("CtxGrant"), token: ctx("string"), prompt: ctx("string?") },
    output: { workspaces: list("AgentWsItem[]"), order: list("string[]"), granted: scalar("boolean") },
    core: "core:none (server/src/ctx/grant-points.ts agentWorkspaces)",
    issue: "#749",
  },
  // 列工作区前要读的各台状态 (#1590): Worker 先问这张清单替 Hub 等, Hub 再按地址重放, DO 不按墙钟等 hxoad; 带 done 时是 Worker 代做完的收回 / 补标结果, 切面只记账 (#1673)
  "agent.workspaces.prefetch": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_DEPLOY,
    input: { grant: ctx("CtxGrant"), done: list("GwDone[]?") },
    output: { fetch: list("GwFetch[]") },
    core: "core:none (server/src/ctx/grant-points.ts agentWorkspacesPrefetch)",
    issue: "#1590",
  },
  // 接入人用令牌改子接入 (#1241, PATCH /ctx/grants/{id}, 要 register): caller 是调用的令牌, grant 是被改的; core 只放行 caller 接进来的子接入, 不改自己, 权限是 caller 的子集, 范围在 caller 范围内
  "agent.grant.delegate": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_DEPLOY,
    input: { caller: ctx("CtxGrant"), grant: ctx("CtxGrant"), scope: ctx("CtxScope?"), perms: ctx("CtxPerm[]?") },
    output: { allow: scalar("boolean"), reason: scalar("string?") },
    core: "core:parent-subset (server/src/ctx/children.ts delegateCore)",
    issue: "#1241",
  },
  // 开通工作区 (#1212, POST /ctx/workspaces, 要 provision 权限): 每个切面先 next 再补自己那几项核验 (hxoa: 工作区, 直授, 项目映射, 登录; gh: GitHub 放行); base 是 AIOA 地址
  "agent.workspace.provision": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_DEPLOY,
    input: { grant: ctx("CtxGrant"), token: ctx("string"), req: ctx("CtxProvisionReq"), base: ctx("string") },
    output: { name: scalar("string"), host: scalar("string?"), path: scalar("string?"), key: scalar("string?"), steps: list("CtxProvisionStep[]"), next: scalar("string?") },
    core: "core:empty-steps (server/src/ctx/workspaces.ts provisionWorkspace; 缺的项由 server/src/ctx/workspaces.ts 补成未配)",
    issue: "#1212",
  },
  // 转授工作区 (#1726, POST /ctx/workspaces/grant, 要 provision 权限): grant 是调度方, req.to 是同颁发人的另一把令牌; hxoa 只授调度方清单里有, 颁发人机器上的, 写进直授表, 那把令牌下次查清单当场带登录
  "agent.workspace.grant": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_DEPLOY,
    input: { grant: ctx("CtxGrant"), token: ctx("string"), req: ctx("CtxWsGrantReq") },
    output: { to: scalar("{ id: string; name: string }"), added: list("string[]"), dropped: list("string[]"), workspaces: list("{ key: string; name: string }[]") },
    core: "core:conflict (server/src/ctx/workspaces.ts grantWorkspace: 没启用 hxoa, 409)",
    issue: "#1726",
  },
  // 换令牌 (#1899): 自动换人 (#1853) 与取消重开 (#1821) 时旧令牌的授权跟到新令牌; to 缺省是新令牌没接成, 只清旧的。hxoa 把同一颁发人记下的直授搬过去并开工作区标记
  "agent.grant.handover": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "from.uid", reach: REACH_DEPLOY,
    input: { from: ctx("CtxGrant"), to: ctx("CtxGrant?") },
    output: { carried: list("string[]") },
    core: "core:none (server/src/ctx/workspaces.ts handoverGrant: 什么都不搬)",
    issue: "#1899",
  },
  // 工作区自检回报 (#2024, POST /ctx/workspaces/check, 要 read): Agent 报到后真连工作区的结果记进它自己的令牌 wsCheck, 能不能干活只看 wsBlockOf; 过了清掉以前因回复字眼记的工作区没开
  "agent.workspace.check": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_DEPLOY,
    input: { grant: ctx("CtxGrant"), check: ctx("CtxWsCheck") },
    output: { grant: ctx("CtxGrant") },
    core: "core:store (server/src/ctx/workspaces.ts checkWorkspace: 写调用者令牌的 wsCheck)",
    issue: "#2024",
  },
  // 无损替换 (#2153): action start 做预检, 影子颁发, 送达接入语 + 续接摘要; tick 推进 (超时回滚, 等完这一回合切换, 宽限到点收尾); undo 宽限内撤回; finish 提前收尾
  "agent.replace.apply": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_DEPLOY,
    input: { grant: ctx("CtxGrant"), by: ctx("string"), req: scalar("ReplaceReq"), base: ctx("string"), now: ctx("number") },
    output: { replace: scalar("CtxReplace | null"), grant: ctx("CtxGrant?") },
    core: "core:seven-steps (server/src/ctx/replace.ts replaceCore)",
    issue: "#2153",
  },
} as const satisfies Record<string, AopPointDef>;
