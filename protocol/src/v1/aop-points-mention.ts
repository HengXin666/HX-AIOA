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
  // 桥接 Agent 在群里的工作状态 (#681): rows 是它在这个群最近的转发记录; until 是客户端留到什么时候
  "agent.mention.work": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_ROOM,
    input: { grant: ctx("CtxGrant"), channel: ctx("string"), rows: ctx("CtxBridgeRow[]"), now: ctx("number") },
    output: { work: scalar("CtxWork?"), until: scalar("number?") },
    core: "core:bridge-work (server/src/ctx/grant-points.ts workMention, 协议 ctxBridgeWork)",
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
    core: "core:review-or-none (server/src/ctx/grant-points.ts replyArchive, workflow/points.ts reviewArchive)",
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
  // 回合回执 (#1209): 桥接回合落定 (完成或出错) 时给起回合的人发什么; from 是起回合那条的发送者 (认不出为 null), reply 是回合最后一段回复, ms 是派出到落定的时长
  // core: 起回合的人 (人, 读写 / 桥接 / 只读 Agent) 收一条 @ (Agent 名, 状态, 用时, 最后一段回复或出错原因), 自己不收, 回执起的回合不再回执; 插件可改收件人, 改文案或短路不发 (to 为空)
  "agent.turn.receipt": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_ROOM,
    input: { grant: ctx("CtxGrant"), channel: ctx("string"), seq: ctx("number"), state: scalar("'done' | 'error'"), from: ctx("TurnReceiptFrom | null"), reason: scalar("string"), reply: scalar("string"), ms: scalar("number"), board: list("string[]") },
    output: { to: scalar("string?"), text: scalar("string") },
    core: "core:turn-receipt (server/src/ctx/receipt.ts)",
    issue: "#1209",
  },
  // 回合落定 (#1358): 桥接回合完成或出错后, 插件跟着自己的状态走 (如待办插件改挂起任务面板上的活); board 是回执里看板一行要列的标题
  // core: 什么也不做, 回空; 插件在 next 之后做自己的事, 把改了的标题并进 board, 多个插件各自追加能共存
  "agent.turn.settled": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid", reach: REACH_DEPLOY,
    input: { grant: ctx("CtxGrant"), state: scalar("'done' | 'error'"), reason: scalar("string"), now: scalar("number") },
    output: { board: list("string[]") },
    core: "core:turn-settled (server/src/ctx/receipt.ts, 空)",
    issue: "#1358",
  },
} as const satisfies Record<string, AopPointDef>;
