// 切点契约登记表的一段 (#578 #1168 第 2 块): 设计第 4 节的核心切点, 原来写死的行为整段搬成 core: (消息入库前, @ 解析, 触发, 推送判定与送达, Agent 种类, 撤回墓碑); 由 aop.ts 合并成 AOP_POINTS
// sync 为真的点在每条消息都过的同步路径上, 服务端经 aop.runSync 调, 只收同步的纯内存切面 (设计第 3.8 节)
import { ctx, list, scalar, trail, REACH_DEPLOY, REACH_ROOM, type AopPointDef } from "./aop-def";

export const AOP_POINTS_CORE = {
  // 消息入库前 (盘点 H 表外的 #176 pipeline): 补全后的信封过一遍, 结果 ev 为 null 是丢弃 (不入库不推送); 旧扩展点 message.beforeSend 的插件 pipeline 是 core 这一段, 照旧按主人的启用跑
  "message.beforeSave": {
    run: "server",
    sync: true,
    subject: "sender",
    subjectAt: "uid", reach: REACH_ROOM,
    input: { ev: scalar("Envelope"), uid: ctx("string?"), channel: ctx("string?") },
    output: { ev: scalar("Envelope | null") },
    core: "core:before-send-pipe (server/src/pipeline.ts Pipeline.ingest, 插件 pipeline message.beforeSend)",
    issue: "#1168",
  },
  // @ 解析 (H17): 外接令牌回帖时这条 @ 了谁与接力深度; mentions 是请求里的显式 @, ref 是引用的那条, cause 是它回应的触发
  "agent.mention.parse": {
    run: "server",
    sync: true,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_ROOM,
    input: { grant: ctx("CtxGrant"), room: ctx("string"), sender: ctx("SourceRef"), mentions: list("string[]"), ref: ctx("Envelope | null"), cause: ctx("number?") },
    output: { mentions: list("string[]"), hop: scalar("number") },
    core: "core:bot-mentions (server/src/ctx/send.ts: 机器人不能 @全体, 引用人才补 @ bots.ts implicitMentionsAllowed, 深度 hopAfter)",
    issue: "#1168",
  },
  // @ 触发外接令牌 (H6): 这条消息触不触发这把令牌; 触发包前文仍经 agent.context.compose
  "agent.trigger.fire": {
    run: "server",
    sync: true,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_ROOM,
    input: { grant: ctx("CtxGrant"), room: ctx("string"), seq: ctx("number"), ev: ctx("Envelope") },
    output: { fire: scalar("boolean") },
    core: "core:ctx-fires (server/src/ctx/service.ts firesCore: 结构化 @, 接力深度 CTX_HOP_MAX, 谁能 @, 群可见)",
    issue: "#1168",
  },
  // 推送路由判定 (H4 H21): 规则引擎 + 旧扩展点 push.route 的插件 pipeline 是 core; 调用方带固定路由 (fixed, H23) 的照旧不进这里, 改成 hint 在 P2 下一块
  "push.decide": {
    run: "server",
    sync: true,
    subject: "recipient",
    subjectAt: "uid", reach: REACH_DEPLOY,
    input: { ev: ctx("Envelope"), uid: ctx("string"), channel: ctx("string?"), kind: ctx("string") },
    output: { action: scalar("RuleAction"), channels: list("DeliveryChannel[]"), rule: scalar("string?"), merged: scalar("number?"), reason: trail("string?") },
    core: "core:rules (server/src/pipeline.ts Pipeline.ingest: rules/engine.ts decide 加插件 pipeline push.route)",
    issue: "#1168",
  },
  // 离线推送送达 (H13 H14): 安卓没 ack 时合并成一次的消息兜底, 和 Agent GUI 审批推送 (seq 0, 只给 webpush), 都只经这里; core 先给被选为 core.push.transport 的插件, 送到了就不走厂商通道, 再按渠道注册表发内置通道; via 是实际发了的通道 (插件为 plugin)
  "push.deliver": {
    run: "server",
    sync: false,
    subject: "recipient",
    subjectAt: "uid", reach: REACH_DEPLOY,
    input: { uid: ctx("string"), seq: ctx("number"), count: ctx("number"), title: scalar("string"), body: scalar("string"), urgent: scalar("boolean"), channels: list("DeliveryChannel[]") },
    output: { via: list("string[]") },
    core: "core:push-transport (server/src/pipeline.ts Pipeline.push: 插件 core.push.transport 加 notify.ts 渠道注册表 DELIVERY_CHANNELS 的 mipush / wxpusher / webpush)",
    issue: "#1168",
  },
  // Agent 种类与接入窗口单独展示的产品 (H1 H24): 随 GET /chats/{channel}/ctx 下发的 featured 与在读名单的种类说明都按它
  "agent.kinds": {
    run: "server",
    sync: false,
    subject: "viewer",
    subjectAt: "uid", reach: REACH_ROOM,
    input: { uid: ctx("string"), channel: ctx("string") },
    output: { kinds: scalar("Record<AgentKind, AgentKindInfo>"), featured: scalar("AgentFeatured") },
    core: "core:agent-kinds (协议 agent-kinds.ts AGENT_KINDS 与实例设置 connectFeatured / FEATURED_PRODUCTS, server/src/ctx/mention.ts chatBots)",
    issue: "#1168",
  },
  // 撤回与删除的墓碑 (H16): 判权之后换墓碑前过一遍; title 是墓碑文案, 路由固定不响铃
  "msg.recall": {
    run: "server",
    sync: false,
    subject: "sender",
    subjectAt: "by", reach: REACH_ROOM,
    input: { ev: ctx("Envelope"), by: ctx("string?"), mode: ctx("DeleteMode"), channel: ctx("string?") },
    output: { title: scalar("string") },
    core: "core:tombstone-text (server/src/recall.ts tombstoneOf, 消息已撤回 / 消息已删除)",
    issue: "#1168",
  },
  // 收信 (#1408): 一封解析好的信写进邮件群 (精简正文, 验证码, 冒充, 级别, R2 原文都在 core:); dedupe 是按 Message-ID 算的去重键, fresh 为假是已有的信重投, same 为真是原样重投一行没写
  "ingest.mail": {
    run: "server",
    sync: false,
    subject: "recipient",
    subjectAt: "by", reach: REACH_DEPLOY,
    input: { input: ctx("MailInput"), via: ctx("MailVia"), dedupe: ctx("string | null"), by: ctx("string?") },
    output: { id: scalar("string"), delivered: scalar("number"), channel: scalar("string?"), fresh: scalar("boolean"), same: scalar("boolean?") },
    core: "core:mail-ingest (server/src/mail/ingest.ts mailIn, 写邮件群 ev 与 R2 原文)",
    issue: "#1408",
  },
  // 邮件规则匹配 (#2284): 一封新信命中哪些规则 (按顺序, stop 截断); 插件可加命中或去掉; Worker 收信时转邮箱的那一段在 Hub 之前, 没有 core, 不经这里
  "mail.rule.match": {
    run: "server",
    sync: false,
    subject: "deploy",
    reach: REACH_DEPLOY,
    input: { mail: ctx("MailInfo"), subject: ctx("string"), rules: ctx("MailRule[]") },
    output: { hits: list("MailRule[]") },
    core: "core:mail-rules-hit (协议 rulesHit)",
    issue: "#2284",
  },
  // 邮件转发 (#2284): 手动转与规则命中都经过; target 是群或邮箱; core: 转进群用 forwardMail; 转邮箱: 手动 (manual) 经 send_email 发正文, 规则命中的已由 Worker 收信时转过, 回 ok 为假
  "mail.forward": {
    run: "server",
    sync: false,
    subject: "deploy",
    reach: REACH_DEPLOY,
    input: { ev: ctx("Envelope"), target: scalar("MailTarget"), by: ctx("string?"), manual: ctx("boolean?") },
    output: { ok: scalar("boolean"), id: scalar("string?"), error: scalar("string?") },
    core: "core:mail-forward-chat (server/src/mail/rules.ts forwardMail; 手动转邮箱 sendOut 经 send_email)",
    issue: "#2284",
  },
  // 权限判定 (H10, #1168 第 3 块): uid 想对资源做 action (room.see 看得到群, ctx.see 外接令牌读得到群, agent.perms 颁发的权限在种类上限里); 非 core 切面只能收紧, 结果与 core 取与 (deny-wins)
  "perm.check": {
    run: "server",
    sync: true,
    subject: "viewer",
    subjectAt: "uid", reach: REACH_DEPLOY,
    input: { uid: ctx("string"), owner: ctx("boolean?"), action: ctx("PermAction"), channel: ctx("string?"), scope: ctx("CtxScope?"), kind: ctx("AgentKind?"), perms: ctx("CtxPerm[]?") },
    output: { allowed: scalar("boolean"), reason: trail("string?") },
    core: "core:perm (server/src/perm.ts permCore: room.see 主人按 ownerSees, 子号按成员; ctx.see 按 ctxSees; agent.perms 按 permsAllowed)",
    issue: "#1168",
  },
  // 部署能力表 (#1480): 同一份 server 在 CF 与自托管 (docker) 上各能做什么; has 只是绑定有没有, 不带值; 部署页与 CF 专属功能 (额度面板, 每日额度检查) 都按结果开关
  "deploy.caps": {
    run: "server",
    sync: false,
    subject: "deploy",
    reach: REACH_DEPLOY,
    input: { target: ctx("DeployTarget"), has: ctx("DeployHas") },
    output: { target: scalar("DeployTarget"), caps: list("DeployCap[]") },
    core: "core:deploy-caps (协议 deploy.ts deployCapsCore, server/src/deploy-caps.ts deployCaps)",
    issue: "#1480",
  },
  // 机器人正文里手写的 "@名字" (#1781): 外接 / 群密钥 Agent, 桥接回帖等机器人发的消息入库前, 认出本群的人记进 mentions, 名字后紧跟正文的补空格; 插件可加认法 (别名) 或收紧
  "message.mention.text": {
    run: "server",
    sync: false,
    subject: "sender",
    reach: REACH_ROOM,
    input: { room: ctx("string"), source: ctx("SourceRef"), text: scalar("string"), mentions: list("string[]"), people: ctx("MentionCandidate[]") },
    output: { text: scalar("string"), mentions: list("string[]") },
    core: "core:text-mentions (server/src/bot-mentions.ts, 协议 textMentions)",
    issue: "#1781",
  },
} as const satisfies Record<string, AopPointDef>;
