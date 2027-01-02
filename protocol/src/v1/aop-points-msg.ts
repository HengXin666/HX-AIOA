// 切点契约登记表的一段 (#578 #1168): 消息与群内操作 (表情, 投票, 编辑, 置顶, 机器人), 外接令牌的文件, 消息流, 回执监听观测, 看板, 议题范围, CF 计量; 由 aop.ts 合并成 AOP_POINTS
import { ctx, list, scalar, REACH_DEPLOY, REACH_ROOM, type AopPointDef } from "./aop-def";

export const AOP_POINTS_MSG = {
  // 消息表情反应 (#999 片1): 贴或取消前过一遍, 可换表情或拦下; user 是贴的人 (账号或 Agent 来源); core: 在 server/src/reactions.ts
  "message.reaction.set": {
    run: "server",
    sync: false,
    subject: "sender",
    subjectAt: "user.id", reach: REACH_ROOM,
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
    subjectAt: "grant.uid", reach: REACH_ROOM,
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
    subjectAt: "grant.uid", reach: REACH_ROOM,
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
    subjectAt: "user.id", reach: REACH_ROOM,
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
    subjectAt: "user.id", reach: REACH_ROOM,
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
    subjectAt: "editor", reach: REACH_ROOM,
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
    subjectAt: "actor.id", reach: REACH_ROOM,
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
    subjectAt: "viewer", reach: REACH_ROOM,
    input: { room: ctx("string"), viewer: ctx("string"), pins: list("MsgPin[]") },
    output: { pins: list("MsgPin[]") },
    core: "core:pin-list-pass (server/src/msg-pin/points.ts)",
    issue: "#1033",
  },
  // 系统提醒 (#1743): 所有服务发给人的提醒都过这里, 定档 need_me / result / log 与去处; uid 是收件账号; core: log 不生成消息, need_me 进收件箱并推送, result 静默进所属群;
  // retract 撤掉同 key 的那条 (处理完, 恢复了); 插件与主人可改档, 改去处, 改正文或短路
  "notice.emit": {
    run: "server",
    sync: false,
    subject: "recipient",
    subjectAt: "uid", reach: REACH_DEPLOY,
    input: { uid: ctx("string"), via: ctx("SourceRef"), kind: ctx("string"), level: scalar("NoticeLevel"), text: scalar("string"), title: scalar("string?"), room: scalar("string?"), key: ctx("string?"), retract: scalar("boolean?") },
    output: { posted: scalar("boolean"), id: scalar("string?") },
    core: "core:notice-levels (server/src/notice/emit.ts)",
    issue: "#1743",
  },
  // 群推送机器人发一条 (#718): bot 是机器人, chat 是它绑定的群, payload 是解析好的请求体; core: 校验字段后转成群消息走默认推送路由, 插件可改正文, 改路由或短路
  "bot.send": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "bot.userId", reach: REACH_ROOM,
    input: { bot: ctx("SourceInfo"), chat: ctx("string"), payload: scalar("PushBotPayload") },
    output: { id: scalar("string"), seq: scalar("number?") },
    core: "core:push-bot-send (server/src/push-bot/points.ts)",
    issue: "#718",
  },
  // 全局消息流订阅 (#1033 片1): 外接令牌或群密钥 (#1195, key 是它的身份与读群白名单, 二者有且只有一个) 开流时过一遍, 可收窄过滤或拒绝; uid 是颁发人; core: 指定的群都要在可读范围内, 否则拒绝 (不越 scope); 可见性仍由服务端先判, 切面放不宽。rooms: 只含 filter.rooms 里此刻可读的群 (开流, 长轮询, Hub 唤醒后长连重建都一样, #1521 #21443), 不为建订阅整表算范围; 每条送不送仍按可见性逐条判
  "ctx.stream.subscribe": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "uid", reach: REACH_DEPLOY,
    input: { uid: ctx("string"), grant: ctx("CtxGrant?"), key: ctx("ChatAgentMe?"), filter: scalar("CtxStreamFilter"), rooms: ctx("string[]"), via: ctx("\"ws\" | \"poll\"") },
    output: { filter: scalar("CtxStreamFilter"), deny: scalar("string?") },
    core: "core:stream-scope (server/src/ctx/stream.ts)",
    issue: "#1033",
  },
  // 全局消息流每条送不送 (#1033 片1): 已过可见性 (令牌的范围, 议题, 过滤器; 群密钥的读群白名单) 的消息才进来; core: 按订阅条件判 (协议 ctxStreamMatches), 切面可改事件或拦下
  "ctx.stream.match": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "uid", reach: REACH_DEPLOY,
    input: { uid: ctx("string"), grant: ctx("CtxGrant?"), key: ctx("ChatAgentMe?"), filter: ctx("CtxStreamFilter"), event: scalar("CtxStreamEvent") },
    output: { deliver: scalar("boolean"), event: scalar("CtxStreamEvent?") },
    core: "core:stream-match (protocol ctxStreamMatches)",
    issue: "#1033",
  },
  // 直连谁 (#1409): 外接令牌问一次哪些 hxoad 有它的读副本, CLI 缓存到过期; core: 颁发人推送已登记总览公钥的 hxoad 接入, 切面可换顺序, 加减主机或给空 (全走 CF)
  "ctx.relay.hosts": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_DEPLOY,
    input: { grant: ctx("CtxGrant"), hosts: scalar("CtxRelayHost[]") },
    output: { hosts: scalar("CtxRelayHost[]") },
    core: "core:relay-hosts (server/src/ctx/relay.ts)",
    issue: "#1409",
  },
  // 操作状态帧送不送 (#1053): 桥接派活状态迁移 (forwarded / switching / delivered / done / failed) 推给能读那个群的流订阅, 只在内存不落库; core: 按订阅条件判 (协议 ctxOpMatches), 切面可改帧 (换说法, 补额度) 或拦下
  "ctx.stream.op": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_DEPLOY,
    input: { grant: ctx("CtxGrant"), filter: ctx("CtxStreamFilter"), op: scalar("CtxOpState") },
    output: { deliver: scalar("boolean"), op: scalar("CtxOpState?") },
    core: "core:stream-op (protocol ctxOpMatches)",
    issue: "#1053",
  },
  // 直连 ask 回复到帧送不送 (#1169): 网关回调或跟进落定时推给发起这次 ask 的令牌的流订阅, 只在内存不落库; core: 同一颁发人, 有 dispatch, 是发起的令牌, 订阅条件按协议 ctxAskMatches; 切面可改帧或拦下
  "ctx.stream.ask": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_DEPLOY,
    input: { grant: ctx("CtxGrant"), filter: ctx("CtxStreamFilter"), uid: ctx("string"), origin: ctx("string?"), reply: scalar("CtxAskReply") },
    output: { deliver: scalar("boolean"), reply: scalar("CtxAskReply?") },
    core: "core:stream-ask (server/src/ctx/stream.ts, protocol ctxAskMatches)",
    issue: "#1169",
  },
  // 按群调度统计 (#1159): 近 3 天群里 @ 网关 Agent 的派活, 完成, 失败, 超时, 在跑; core: 一条只走两个部分索引的 SQL 读时算, 插件可改口径或加列
  // prevRooms (#1736): 上一个 3 天每群的计数数组 (每日汇总求和), 出口按看的人收窄后算合计与可比的结论行
  "dispatch.stats.read": {
    run: "server",
    sync: false,
    subject: "viewer",
    subjectAt: "uid", reach: REACH_DEPLOY,
    input: { uid: ctx("string"), since: scalar("number"), now: scalar("number") },
    output: { since: scalar("number"), now: scalar("number"), windowMs: scalar("number"), rooms: list("DispatchStatsRoom[]"), prevRooms: scalar("Record<string, number[]>?") },
    core: "core:bridge-window (server/src/ctx/dispatch-stats.ts)",
    issue: "#1159",
  },
  // 派活没接成的原因 (#1294): 回合落定出错时分类, 四类之一才记进表 (总览, 人员池计数与名单, 拒接冷却 30 分钟并自动规范初始化重接, #2234); decline 是回复认出的拒接类, said 是原话; core: 协议 dispatchFailOf, 切面可改分类或原话, 给空 kind 不记
  "dispatch.fail.classify": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_DEPLOY,
    input: { grant: ctx("CtxGrant"), room: ctx("string"), seq: ctx("number"), reason: ctx("string"), decline: ctx("DispatchFailKind?"), said: ctx("string") },
    output: { kind: scalar("DispatchFailKind?"), said: scalar("string") },
    core: "core:dispatch-fail (protocol dispatchFailOf)",
    issue: "#1294",
  },
  // 回执监听观测 (#1209): 近 3 天每个桥接 Agent 谁在听 (收过回执的人, 此刻挂着订阅的连接), 回执数, 省下的等待; core: 一条走 ctx_bridge_settled 的 SQL 读时算, 出口按看的人收窄群
  // prevRooms (#1736): 上一个 3 天每群的 [应回执, 回执, 省下分钟] (每日汇总求和), 出口收窄后算合计与可比的结论行
  "receipt.stats.read": {
    run: "server",
    sync: false,
    subject: "viewer",
    subjectAt: "uid", reach: REACH_DEPLOY,
    input: { uid: ctx("string"), since: scalar("number"), now: scalar("number") },
    output: { since: scalar("number"), now: scalar("number"), windowMs: scalar("number"), agents: list("ReceiptAgentStats[]"), prevRooms: scalar("Record<string, number[]>?") },
    core: "core:receipt-window (server/src/ctx/receipt-stats.ts)",
    issue: "#1209",
  },
  // 交接观测 (#2420): 派活, 交接, 断链, 落定, 主人追问各过一次; core 按 (群, 触发 seq, 接活方) 写一行 handoff_obs, 切面可改列或给 null 丢掉
  "handoff.observe": {
    run: "server",
    sync: false,
    subject: "deploy",
    reach: REACH_DEPLOY,
    input: { obs: scalar("HandoffObs") },
    output: { obs: scalar("HandoffObs | null") },
    core: "core:handoff-log (server/src/ctx/handoff-quant.ts)",
    issue: "#2420",
  },
  // 交接检测器 (#2420): 每日汇总时每件事过一次, hits 只记进汇总不改任何派活行为 (影子模式); core 报转手, 乒乓, 超深, 空转四条的值
  "handoff.detect": {
    run: "server",
    sync: false,
    subject: "deploy",
    reach: REACH_DEPLOY,
    input: { day: scalar("string"), topic: ctx("HandoffTopicDay"), rows: list("HandoffObs[]") },
    output: { hits: list("HandoffHit[]") },
    core: "core:shadow (protocol handoffShadowCore)",
    issue: "#2420",
  },
  // 交接量化读 (#2420): 近 days 天每天的样本 (归档的取归档, 还没归档的现算), 出口按看的人收窄群后算分位与影子命中
  "handoff.quant.read": {
    run: "server",
    sync: false,
    subject: "viewer",
    subjectAt: "uid", reach: REACH_DEPLOY,
    input: { uid: ctx("string"), days: scalar("number"), now: scalar("number") },
    output: { since: scalar("number"), now: scalar("number"), days: list("HandoffDay[]"), missing: list("string[]"), why: scalar("Record<string, HandoffMissWhy>?") },
    core: "core:handoff-days (server/src/ctx/handoff-day.ts)",
    issue: "#2420",
  },
  // 任务看板读 (#1062): 外接令牌读颁发人的看板, items 是各派活方的活; core: 原样给 (要 read 权限, 服务端先判), 插件可过滤或改写
  "todo.board.read": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_DEPLOY,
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
    subjectAt: "grant.uid", reach: REACH_DEPLOY,
    input: { grant: ctx("CtxGrant"), inputs: list("TodoInput[]") },
    output: { inputs: list("TodoInput[]"), deny: scalar("string?") },
    core: "core:board-own-group (server/src/ctx/board.ts)",
    issue: "#1062",
  },
  // 待办改已完成前 (#2310, 调研 D25 落定不等于完成): 看板写, 通用 pdata 写, 插件动作, 旧待办接口四处都过; core: Agent 是这条的负责人 (who 里有它) 就 deny, 人与派活方照常; 插件可放宽或收紧
  "todo.done.check": {
    run: "server",
    sync: true,
    subject: "resource-owner",
    subjectAt: "uid", reach: REACH_DEPLOY,
    input: { uid: ctx("string"), by: ctx("string"), agent: ctx("boolean"), from: scalar("TodoState?"), to: scalar("TodoState?"), who: scalar("string?") },
    output: { deny: scalar("string?") },
    core: "core:todo-done-deny (protocol/src/v1/todo-board.ts todoDoneDeny)",
    issue: "#2310",
  },
  // 任务完成守卫 (#2422): 看板行 / 议题 / 待办改成 done 前问一次; writer 是谁在写 (TASK_WRITER_KINDS), item 是那一条, evidence 是验收证据 (repo#pr@sha 加评审结论与 check 汇总)
  // core: verify-only, 本来就是 done 或人 / 服务端写放行; 评审与 CI 要评审通过且 check 全绿; Agent 写看板行一律不放行 (提示写 needs_verify 附 PR 链接), 写生活待办只拦负责人勾自己的活; 插件可按分组短路放行或收紧
  "task.done.guard": {
    run: "server",
    sync: true,
    subject: "resource-owner",
    subjectAt: "uid", reach: REACH_DEPLOY,
    input: { uid: ctx("string"), writer: ctx("TaskWriter"), item: ctx("TaskDoneItem"), evidence: scalar("TaskDoneEvidence?") },
    output: { allow: scalar("boolean"), why: scalar("string?") },
    core: "core:verify-only (protocol/src/v1/todo-board.ts taskDoneVerifyOnly)",
    issue: "#2422",
  },
  // 验收落定 (#2422): 评审节点给了结论或 CI 跑完时, 这个 PR 在 sha 上的验收结果 (TaskVerifyIn); done 是改成已完成的看板行标题
  // core: board-done, 评审通过且 check 全绿时把这个 PR 的看板行 (link 是它, 或同仓库 issue 在 Closes 里; 待验收或进行中) 以服务端角色经 task.done.guard 写 done, 说明带 repo#pr@sha; 证据不齐不动; 插件可改匹配或改写结果
  "task.verify.settle": {
    run: "server",
    sync: false,
    subject: "resource-owner",
    subjectAt: "uid", reach: REACH_DEPLOY,
    input: { uid: ctx("string"), repo: ctx("string"), pr: ctx("number"), sha: ctx("string"), review: scalar("'pass' | 'fix'"), checks: scalar("'green' | 'red' | 'pending'"), closes: list("number[]"), now: scalar("number") },
    output: { done: list("string[]") },
    core: "core:board-done (server/src/ctx/board.ts boardDone)",
    issue: "#2422",
  },
  // 看板跟着回合 (#1266): 桥接回合落定时, 颁发人看板上 who 是它且进行中的活; core: 停下的改待验收 (#2422), 出错的改挂起, 说明前面写原因 (失败原因或已停下待验收), 插件可改写或给空不动
  "todo.board.follow": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_DEPLOY,
    input: { grant: ctx("CtxGrant"), state: scalar("'done' | 'error'"), reason: scalar("string"), items: list("TodoItem[]"), now: scalar("number") },
    output: { inputs: list("TodoInput[]") },
    core: "core:board-follow (server/src/plugins/todo-board-follow.ts, 待办插件自己的切点)",
    issue: "#1266",
  },
  // 待办跟着议题 (#2149): 议题结单 (done / dropped) 或评审件点头 (approved) 时, 颁发人账号的待办与看板行 items (全量, 由切点挑关联的)
  // core: 关联 = topic 等于议题 id, 或没写 topic 而标题写着 议题#N; 结单 done 未完成的改已完成, dropped 改放弃, 点头把待进行与挂起的改进行中; 说明前面写一行原因; 周期待办与评审件行不动; 插件可改关联规则, 改写结果或给空不动
  "todo.topic.follow": {
    run: "server",
    sync: false,
    subject: "resource-owner",
    subjectAt: "uid", reach: REACH_DEPLOY,
    input: { uid: ctx("string"), topic: ctx("TodoTopicRef"), cause: scalar("'approved' | 'done' | 'dropped'"), by: ctx("string"), items: list("TodoLinked[]"), now: scalar("number") },
    output: { inputs: list("TodoTopicWrite[]") },
    core: "core:topic-follow (server/src/plugins/todo-topic.ts, 待办插件自己的切点)",
    issue: "#2149",
  },
  // 原话即待办 (#2259): 读待办时主人的原话绑定 sources (绑定, 原话全文, 关联议题状态) 现算成待办行, 不写库
  // core: 一条绑定一条, 标题是原话, 到实测 (原话没写实测的到部署) 或议题结单算完成, 议题放弃算放弃, 开工后进行中; 插件可改标题, 完成判据, 或删掉某些行
  "todo.ledger.rows": {
    run: "server",
    sync: false,
    subject: "resource-owner",
    subjectAt: "uid", reach: REACH_DEPLOY,
    input: { uid: ctx("string"), sources: list("LedgerSource[]") },
    output: { items: list("LedgerLinked[]") },
    core: "core:ledger-rows (server/src/plugins/todo-ledger.ts, 待办插件自己的切点)",
    issue: "#2259",
  },
  // 外接令牌读 CF 计量 (#1106): 当天 (prev 为前一天) 的全账号用量与 Hub 的 SQL 计量; core: 颁发人账号还在 (能登录读 /cf/sql 的人) 就现取 (用量 10 分钟缓存), 插件可 deny 拦下或删减明细
  "agent.cf.read": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_DEPLOY,
    input: { grant: ctx("CtxGrant"), prev: scalar("boolean"), now: scalar("number") },
    output: { report: scalar("CtxCfReport?"), deny: scalar("string?") },
    core: "core:cf-issuer-read (server/src/ctx/cf.ts)",
    issue: "#1106",
  },
  // 跨群读防泄漏 (#723): tasks 是这次读为哪些群的任务, rooms 是范围内候选群; 结果放行的群与拦下的原因
  "agent.read.guard": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_DEPLOY,
    input: { grant: ctx("CtxGrant"), tasks: ctx("string[]"), rooms: ctx("string[]") },
    output: { rooms: list("string[]"), denied: list("{ room: string; reason: string }[]") },
    core: "core:read-guard (server/src/ctx/access.ts readGuardCore)",
    issue: "#723",
  },
  // 议题范围 (#844): 只在议题里接入的令牌能读哪些议题, 能不能读群流
  "agent.topic.reach": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_ROOM,
    input: { grant: ctx("CtxGrant"), topic: ctx("Topic") },
    output: { topics: list("number[]"), stream: scalar("boolean") },
    core: "core:topic-only (protocol ctxTopicReachCore)",
    issue: "#844",
  },
  // 议题里 @ 调去别的议题的桥接 Agent (#2075): 它在这个议题发过言 (spoke) 且没在跑 (idle) 就跟回来, 范围改到这个议题再触发
  "agent.topic.follow": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_ROOM,
    input: { grant: ctx("CtxGrant"), topic: ctx("Topic"), by: ctx("string"), spoke: ctx("boolean"), idle: ctx("boolean") },
    output: { follow: scalar("boolean") },
    core: "core:topic-follow (protocol ctxTopicFollowCore)",
    issue: "#2075",
  },
  // 外接令牌开 / 改 / 结议题 (#862): mine 是议题里有消息 @ 了它
  "agent.topic.write": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_ROOM,
    input: { grant: ctx("CtxGrant"), room: ctx("string"), op: ctx("TopicWriteOp"), topic: ctx("Topic?"), patch: scalar("TopicPatch?"), mine: ctx("boolean") },
    output: { allow: scalar("boolean") },
    core: "core:topic-write (protocol ctxTopicWriteCore)",
    issue: "#862",
  },
  // 结议题时议题里的 Agent 删除或回到群里 (#881): issuer 是接入人在操作, owner 是群主
  "agent.topic.release": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_DEPLOY,
    input: { grant: ctx("CtxGrant"), by: ctx("string"), topic: ctx("number"), action: ctx("TopicAgentRelease"), issuer: ctx("boolean"), owner: ctx("boolean") },
    output: { allow: scalar("boolean"), reason: scalar("string?") },
    core: "core:issuer-or-owner (protocol topicReleaseCore)",
    issue: "#881",
  },
  // Bot 工作面板 (#1115 P3): 外接 Agent 的处理中状态变了, 顺带推给能直连的总览源; core 空
  "overview.event.forward": {
    run: "server",
    sync: false,
    subject: "deploy",
    reach: REACH_DEPLOY,
    input: { events: list("OverviewEvent[]") },
    output: {  },
    core: "core:none (server/src/ctx/grant-points.ts overviewForward)",
    issue: "#1115",
  },
} as const satisfies Record<string, AopPointDef>;
