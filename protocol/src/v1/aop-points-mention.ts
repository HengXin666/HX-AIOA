// 切点契约登记表的一段 (#578 #1168): @ 送达, 桥接转发与回发, 回合与回合回执, 投递状态; 由 aop.ts 合并成 AOP_POINTS
import { ctx, list, scalar, REACH_DEPLOY, REACH_ROOM, type AopPointDef } from "./aop-def";

export const AOP_POINTS_MENTION = {
  // @ 投递状态 (#661): 某群第 seq 条消息 @ 到的外接令牌 id 送没送到; by 是发消息的人 (只有他能查)
  "agent.mention.status": {
    run: "server",
    sync: false,
    subject: "sender",
    subjectAt: "by", reach: REACH_ROOM,
    input: { id: ctx("string"), channel: ctx("string"), seq: ctx("number"), by: ctx("string") },
    output: { id: scalar("string"), name: scalar("string"), state: scalar("MentionDeliveryState"), reason: scalar("string?") },
    core: "core:delivery-status (server/src/ctx/grant-points.ts mentionStatus, CtxService.status / api-agent-next pollStatus)",
    issue: "#661",
  },
  // 桥接 (#672): 群里 @ 经网关接入的 Agent, 以接入人身份经网关转给它; files 是要一起转的附件, fresh 是这一回合进新对话
  "agent.mention.forward": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_ROOM,
    input: { grant: ctx("CtxGrant"), channel: ctx("string"), seq: ctx("number"), by: ctx("string"), text: scalar("string"), files: list("FileRef[]?"), fresh: scalar("boolean?") },
    output: { handled: scalar("boolean"), messageId: scalar("string?") },
    core: "core:bridge-forward (server/src/ctx/service.ts CtxService.forward)",
    issue: "#672",
  },
  // 补充 (#778): 人引用了一条消息没 @ 这把令牌, 算不算给它的补充; hop 是接力层数
  "agent.mention.supplement": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_ROOM,
    input: { grant: ctx("CtxGrant"), channel: ctx("string"), seq: ctx("number"), by: ctx("string"), hop: ctx("number"), ref: ctx("{ seq: number; mentioned: boolean; own: boolean }") },
    output: { supplement: scalar("boolean") },
    core: "core:human-ref-only (server/src/ctx/grant-points.ts supplementMention)",
    issue: "#778",
  },
  // 落定后放行在忙时拦下的话 (#2350 P4): seq 是那一回合, items 是期间拦下的 Agent @; keep 是有新内容要转的, text 是合成的一条, keep 空就都丢弃
  "agent.mention.nudge": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_ROOM,
    input: { grant: ctx("CtxGrant"), channel: ctx("string"), seq: ctx("number"), items: ctx("NudgeItem[]") },
    output: { keep: list("number[]"), text: scalar("string") },
    core: "core:nudge-news (server/src/ctx/nudge.ts releaseNudges, 协议 nudgeCore: 去掉 @ 与催促词为空即纯催)",
    issue: "#2350",
  },
  // 新 @ 并进上一回合 (#827): running 是它还在跑, reset 是之间重置过接入
  "agent.turn.merge": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_ROOM,
    input: { grant: ctx("CtxGrant"), channel: ctx("string"), seq: ctx("number"), by: ctx("string"), hop: ctx("number"), turn: ctx("number"), running: ctx("boolean"), reset: ctx("boolean") },
    output: { merge: scalar("boolean") },
    core: "core:merge-running (server/src/ctx/grant-points.ts mergeTurn)",
    issue: "#827",
  },
  // 定时巡群被 @ (#752): title 是任务标题, prompt 是渲染好的转发正文; handled 为真时这条记为已处理; 群密钥没有颁发人字段, 主体取不到时链退回任一账号启用
  "agent.trigger.deliver": {
    run: "server",
    sync: false,
    subject: "issuer",
    reach: REACH_ROOM,
    input: { agent: ctx("ChatAgent"), channel: ctx("string"), seq: ctx("number"), by: ctx("string"), text: ctx("string"), title: scalar("string"), prompt: scalar("string") },
    output: { handled: scalar("boolean") },
    core: "core:wait-next-poll (server/src/ctx/grant-points.ts deliverTrigger)",
    issue: "#752",
  },
  // 桥接回发 (#687): 一回合一张回合卡, step 是这次怎么改卡; ok 为假时 text 是出错原因
  "agent.mention.reply": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_ROOM,
    input: { grant: ctx("CtxGrant"), channel: ctx("string"), seq: ctx("number"), ok: ctx("boolean"), step: scalar("TurnStep"), text: scalar("string?") },
    output: { posted: scalar("boolean") },
    core: "core:bridge-reply (server/src/ctx/service.ts CtxService.reply)",
    issue: "#687",
  },
  // 桥接 Agent 在群里的工作状态 (#681, #2350): rows 是它在这个群最近的转发记录, work.turn 是九态 (turnStateOf); until 是客户端留到什么时候
  // facts (#2403): 最新一回合盯梢记的心跳与问不清 (只在内存), 没有新回复但网关说在跑的长任务据它续上, 问不清时 work.unsure
  "agent.mention.work": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_ROOM,
    input: { grant: ctx("CtxGrant"), channel: ctx("string"), rows: ctx("CtxBridgeRow[]"), now: ctx("number"), facts: ctx("TurnFacts") },
    output: { work: scalar("CtxWork?"), until: scalar("number?") },
    core: "core:bridge-work (server/src/ctx/grant-points.ts workMention, 协议 ctxBridgeWork 调 turnStateOf)",
    issue: "#681",
  },
  // 网关接入的 Agent 连不连得上 (#861): core 不认识网关, 给空 (离线)
  "agent.gateway.online": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_ROOM,
    input: { grant: ctx("CtxGrant"), channel: ctx("string"), now: ctx("number") },
    output: { reach: scalar("CtxReach?") },
    core: "core:unknown (server/src/ctx/grant-points.ts gatewayOnline)",
    issue: "#861",
  },
  // 回合卡的完整执行记录 (#712): by 是要看的人, allowed 是 core 算的能不能看; denied 为真时 403; session 是这个群的上游对话
  "agent.turn.record": {
    run: "server",
    sync: false,
    subject: "viewer",
    subjectAt: "by", reach: REACH_ROOM,
    input: { grant: ctx("CtxGrant"), channel: ctx("string"), seq: ctx("number"), by: ctx("string"), mid: ctx("string"), allowed: scalar("boolean"), limit: scalar("number"), session: ctx("{ accountId: string; projectId: string }?") },
    output: { items: list("TurnRecordItem[]?"), note: scalar("string?"), denied: scalar("boolean?") },
    core: "core:allowed-or-denied (server/src/ctx/grant-points.ts turnRecord)",
    issue: "#712",
  },
  // 网关回复落定 (#641): 转进绑定这个会话的授权所在的群归档; sent 是转了几条
  "agent.reply.archive": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "uid", reach: REACH_DEPLOY,
    input: { uid: ctx("string"), gateway: ctx("string"), accountId: ctx("string"), projectId: ctx("string"), text: scalar("string"), status: ctx("string") },
    output: { sent: scalar("number") },
    core: "core:none (server/src/ctx/grant-points.ts replyArchive)",
    issue: "#641",
  },
  // 它在本群做什么 (#779): 结果随 GET /chats/{channel}/ctx 的 card 下发; core 没有, 管进度卡的插件给最新一张未完成的
  "agent.work.card": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_ROOM,
    input: { grant: ctx("CtxGrant"), channel: ctx("string") },
    output: { card: scalar("ProgressCard?"), progress: scalar("AgentProgress?") },
    core: "core:none (server/src/ctx/grant-points.ts workCard)",
    issue: "#779",
  },
  // 派活闭环 (#612 P11): 群里 @ 外接令牌说 做 #N; handled 为假时照普通 @ 送达
  "workspace.dispatch": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_ROOM,
    input: { grant: ctx("CtxGrant"), channel: ctx("string"), seq: ctx("number"), by: ctx("string"), issue: ctx("number"), mode: scalar("\"continue\" | \"reset\""), text: scalar("string"), now: ctx("number") },
    output: { handled: scalar("boolean") },
    core: "core:not-handled (server/src/ctx/grant-points.ts dispatchMention)",
    issue: "#612",
  },
  // 进度卡换内容: (卡片, 事件) → 新卡片
  "workspace.card.update": {
    run: "server",
    sync: false,
    subject: "resource-owner",
    reach: REACH_DEPLOY,
    input: { card: ctx("ProgressCard"), event: scalar("ProgressEvent") },
    output: { issue: scalar("number"), title: scalar("string?"), url: scalar("string?"), agent: scalar("string"), state: scalar("\"done\" | \"queued\" | \"working\" | \"blocked\""), origin: scalar("\"hark\" | \"group\""), step: scalar("ProgressStep?"), branch: scalar("string?"), pr: scalar("ProgressPr?"), ckpt: scalar("ProgressCkpt?"), blocker: scalar("string?"), prev: scalar("ProgressPrev?"), act: scalar("ProgressAct?"), at: scalar("number") },
    core: "core:card-step (server/src/ctx/grant-points.ts cardUpdate, 协议 cardStep)",
    issue: "#612",
  },
  // 回合回执 (#1209): 桥接回合落定 (完成或出错) 时给起回合的人发什么; from 是起回合那条的发送者 (认不出为 null), reply 是回合最后一段回复, ms 是派出到落定的时长, segs 是这一回合上游共回了几段 (#2350); cause 是落定原因, delivery 是回合卡里的 PR / commit 链接 (#2422)
  // core: 派活的 Agent (读写 / 桥接 / 只读) 收一条 @ (Agent 名, 已停下 + 落定原因或出错, 用时, 段数, 交付线索或无交付物, 最后一段回复或出错原因, 看板改待验收的行), 起回合的是人时不发 (#1784, 人看回合卡本身), 自己不收, 回执起的回合不再回执; 插件可改收件人, 改文案或短路不发 (to 为空)
  "agent.turn.receipt": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_ROOM,
    input: { grant: ctx("CtxGrant"), channel: ctx("string"), seq: ctx("number"), state: scalar("'done' | 'error'"), from: ctx("TurnReceiptFrom | null"), reason: scalar("string"), reply: scalar("string"), ms: scalar("number"), board: list("string[]"), segs: scalar("number"), cause: scalar("TurnSettleCause?"), delivery: list("string[]") },
    output: { to: scalar("string?"), text: scalar("string") },
    core: "core:turn-receipt (server/src/ctx/receipt.ts)",
    issue: "#1209",
  },
  // 派活回合完成门 (#2310, research D20): Agent 派的活落定为完成前问一次; reply 是回合最后一段回复, tries 是这一回合已退回几次, on 是实例设置 turnGate (为假时不取回合正文, reply 给空)
  // core: 没开或起回合的不是 Agent 时放行; 回复有 工作区 + 分支 或 PR / issue 链接之一放行; 都没有且 tries 小于 2 时退回 (ask 送回同一回合), 退满放行并给 mark 进回执; 插件可改判据, 改话或短路放行
  "agent.turn.gate": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_ROOM,
    input: { grant: ctx("CtxGrant"), channel: ctx("string"), seq: ctx("number"), from: ctx("TurnReceiptFrom | null"), reply: scalar("string"), tries: ctx("number"), on: ctx("boolean") },
    output: { pass: scalar("boolean"), ask: scalar("string?"), mark: scalar("string?") },
    core: "core:turn-gate (server/src/ctx/receipt.ts coreGate, 协议 turnGateMissing)",
    issue: "#2310",
  },
  // 回合落定 (#1358): 桥接回合停下 (state done, 不是任务完成, #2422) 或出错后, 插件跟着自己的状态走 (如待办插件把看板上的活改待验收或挂起); board 是回执里看板一行要列的标题
  // cause (#2422) 是落定原因 (TURN_SETTLE_CAUSES: 网关说完了还是安静多久猜的), 盯梢以外的落定 (人停, 出错收口) 不带
  // core: 什么也不做, 回空; 插件在 next 之后做自己的事, 把改了的标题并进 board, 多个插件各自追加能共存
  "agent.turn.settled": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_DEPLOY,
    input: { grant: ctx("CtxGrant"), state: scalar("'done' | 'error'"), reason: scalar("string"), now: scalar("number"), cause: scalar("TurnSettleCause?") },
    output: { board: list("string[]") },
    core: "core:turn-settled (server/src/ctx/receipt.ts, 空)",
    issue: "#1358",
  },
  // 回合存储 (#22166): 一回合的卡 (key, key#2 ...) 从哪读; sid 是来源 id, key 是 bridge:<起回合那条的 seq>; 结果每张带 ev (在 ev 里的 seq 大于 0, 插件后端里进行中的 seq 为 0) 与 lost (休眠前开的, 中间版可能丢了)
  // core: 按去重键从 ev 读 (server/src/ctx/send.ts turnSlots); 云 Agent 插件: DO 内存 (醒来先从插件后端拉回) 里有这一回合就给它, 没有交给 core
  "agent.turn.load": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_ROOM,
    input: { grant: ctx("CtxGrant"), room: ctx("string"), sid: ctx("string"), key: ctx("string") },
    output: { cards: list("TurnSlot[]") },
    core: "core:turn-load-ev (server/src/ctx/turn-store.ts)",
    issue: "#22166",
  },
  // 回合存储 (#22166): 写回合卡这一步改了的几张 (writes, 第一张引用 ref); durable 是进行中这一步也要落 (补充), settle 是落定
  // core: 每张经 pipeline 按去重键写 ev (开张插, 首段删旧插新, 中间版只发实时帧, 落定原地写记 rev, 即 #1350 #1463 的写法); 云 Agent 插件: 进行中的存插件后端 + DO 内存 + 临时帧 turn, 首段插一行 ev 定位置 (不删), 落定原地写它 (记 rev), 后端不通交给 core
  "agent.turn.store": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_ROOM,
    input: { grant: ctx("CtxGrant"), room: ctx("string"), key: ctx("string"), source: ctx("SourceRef"), writes: list("TurnWrite[]"), ref: scalar("number | null"), durable: scalar("boolean"), settle: scalar("boolean") },
    output: { stored: scalar("number") },
    core: "core:turn-store-ev (server/src/ctx/turn-store.ts)",
    issue: "#22166",
  },
  // 回合过程 (#2444): 盯梢每轮把网关会话里这一回合映射成卡上的步骤 / 计划 / 等批准, 结果随这一轮的 live 步经 agent.mention.reply 改卡; list 是此刻取到的会话, mid 是那次转发, cur 是盯梢游标
  // core: 本回合带 id 的工具调用成步骤, 最后一次待办类工具 (TodoWrite / update_plan) 输入成计划, 游标后还在生成那条的 asks 或等输入成等批准; 插件可改映射, 加子任务派生清单, 或清空不画
  "agent.turn.steps": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "uid", reach: REACH_DEPLOY,
    input: { uid: ctx("string"), gateway: ctx("string"), mid: ctx("string"), cur: ctx("string"), list: list("CloudMessage[]") },
    output: { steps: list("MsgCardStep[]"), plan: scalar("MsgCardPlan | null"), ask: scalar("MsgCardAsk | null") },
    core: "core:turn-steps (server/src/cloud-agent/turn-run-map.ts turnRunNow)",
    issue: "#2444",
  },
  // 回合回放 (#22166): 刷新 (GET /chats/{channel}/turns) 与长连接连上时补回进行中的卡; room 不给是这个人看得到的全部群
  // core: 空 (进行中的卡就是 ev 消息, 客户端照常补拉); 云 Agent 插件: DO 内存里的, 醒来先从插件后端拉回
  "agent.turn.replay": {
    run: "server",
    sync: false,
    subject: "viewer",
    subjectAt: "uid", reach: REACH_DEPLOY,
    input: { uid: ctx("string"), room: ctx("string?") },
    output: { turns: list("LiveTurn[]") },
    core: "core:turn-replay-none (server/src/ctx/turn-store.ts)",
    issue: "#22166",
  },
  // 回执发出 (#22166 #1784): agent.turn.receipt 定了发给谁, 写什么之后, 这一条怎么到收件人; ref 是起回合那条的 seq
  // core: 有落定的回合卡就并进它的尾部 (卡 @ 收件人, data.rcpt, 正文末尾接回执, 换新 seq 顶到群里最新), 没有才以桥接 Agent 身份单发一条引用它, @ 收件人的消息 (去重键 rcpt:<状态>:<seq>)
  "agent.turn.receipt.post": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_ROOM,
    input: { grant: ctx("CtxGrant"), channel: ctx("string"), seq: ctx("number"), state: scalar("'done' | 'error'"), to: scalar("string"), text: scalar("string") },
    output: { posted: scalar("boolean") },
    core: "core:receipt-message (server/src/ctx/receipt.ts postReceipt)",
    issue: "#22166",
  },
} as const satisfies Record<string, AopPointDef>;
