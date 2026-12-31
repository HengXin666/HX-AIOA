import { type PromptId, bridgeAdmitCore, type BridgeAdmitIn, type BridgeAdmitOut, type NudgeItem, agentAdapterOf, type AgentAdapter, type DispatchFailKind, type CtxProvisionReq, type CtxProvisioned, type CtxWsGrantReq, type CtxWsGranted, type CtxWsCheck, type OverviewEvent, QUOTA_STATUSES, AGENT_INIT_VERSION, agentFace, animeSeedOf, type AgentFace, type AgentFaceInput, type AgentTemplate, DISPATCH_MODE_DEFAULT, cardStep, ctxAgentMode, ctxBridgeWork, type CtxBridgeRow, type TurnFacts, type CtxReach, type CtxWork, type CtxAgentMode, type AgentDispatched, type AgentProduct, type CtxMention, type CtxPerm, type AgentSessionReset, type CtxGrant, type DispatchMode, type MentionDelivery, type AgentProgress, type ProgressCard, type ProgressEvent, type SessionTarget, type CtxGrantTarget, type CloudAgentSendMedia, type FileRef, type CtxWorkspace, type CtxWsItem, type AgentWsList, type TurnStep, type TurnRecordItem, TURN_RECORD_NONE, MENTION_AGENT_PREFIX, type ChatAgent, type Flow, type FlowConfirm, type FlowKindInfo, type FlowRun, type FlowRunAct, type FlowSession, type FlowSpec, type FlowTriggerInfo, type Envelope, type CtxTopicReach, type Topic, type TopicRef, type TopicAnchor, type TopicPatch, type TopicWriteOp, type TopicAgentRelease, type TopicCandidate, type MappingPlace, type RepoRef, type CtxAgents, type CtxDispatchReq, type CtxDispatched, type CtxDispatchReply, type CtxDispatchBridgeReq, type CtxDispatchBridged, type CtxAgentPlaced, type CtxAgentPatchReq, type CtxGatewayAgent, type CtxRegisterReq, type CtxScope, type CtxAgentGroup, type CtxHandoff, type CtxHandoffPatch, type HandoffCause, type CloudQuotaMeter, type QuotaCause, type QuotaCandidate, type KbHit, type KbSourceInfo, type KbRef, type ReactionUser, type MsgPin, type MsgPinAllowIn, type MsgPinAllowOut, type SourceInfo, type PushBotPayload, type PushBotSent, type CtxStreamFilter, type CtxStreamEvent, type ChatAgentMe, type CtxOpState, type CtxOpQuota, type CtxOpReason, type CloudRunFailReason, type AopReach, cloudRunFailOf, type CtxCfReport, type CfEndpoints, type CfEpDays, type CfEpHour, type DispatchStats, type CtxAskReply, type RoomDispatchStats, type AgentFeatured, type AgentKind, type AgentKindInfo, type AopOpPoint, type AopSyncPointId, type DeleteMode, type DeliveryChannel, type MailInput, type MailVia, type RuleAction, type SourceRef, type ReceiptStats, type CtxRelayHost, type DeployCaps, type DeployHas, type DeployTarget, type MentionCandidate } from "@hx-aioa/protocol";
import { pollStatus } from "../api-agent-next";
import type { Minted } from "../auth";
import { CODE_CONFLICT } from "../constants";
import type { Core } from "../core";
import { ApiFail } from "../http";
import { ERR_CTX_DELIVER, ERR_CTX_NO_GATEWAY, ERR_CTX_NO_SESSION, ERR_CTX_SCOPE, ERR_RECONFIGURE_ISSUER, connectDeliverTitle } from "./constants";
import type { PluginContext } from "../plugins/sdk/types";
import { agentBook, say, type PromptBook } from "../prompts/book";
import type { GrantReq } from "./store";
import { issuerSeesScope, readGuardCore } from "./access";
import { aop } from "../aop/run";
import type { AopJp, AspectMeta } from "../aop/types";
import type { RunsIn, RunsOut } from "../cloud-agent/run-hub";
import type { VpsReachPoints, VpsStoreReq, VpsStoreRes } from "../feed-store";
import type { GwDone, GwFetch } from "../cloud-agent/gw-prefetch";
import type { TurnPoints } from "./turn-store";
import type { ReplacePoints } from "./replace";
import type { EvPoints } from "../store-ev";
import type { NoticePoints } from "../notice/emit";
import type { DispatchPoints } from "./dispatch-points";
import type { AdvancePoints } from "./advance-points";
import { passGate } from "./dispatch-gate";
import type { LocalPoints } from "./local-points";
import type { HandoffPoints } from "./handoff-quant";
import { handoffTick } from "./handoff-quant";
import type { IdlePoints } from "./idle-watch";
import type { HubPoints } from "./hub-detect";
import type { TodoPoints } from "../plugins/todo-points";
import type { TopicPoints } from "../topic/points";
import type { ConvergePoints } from "../converge/points";
import type { ThreadPoints } from "./thread-points";
import type { GithubPoints } from "../github/vcs-points";
import type { VcsReadPoints } from "../vcs/pr-read";
import type { VcsWritePoints } from "../vcs/points";
import type { CodeReviewPoints } from "../codereview/points";
import type { ContextPoints } from "../context/points";
import type { MailPoints } from "../mail/rules";
import type { AvatarPoints } from "../avatar/points";
import { withShown } from "../avatar/points";
import { pruneReceiptDue } from "./receipt";
import { pruneGoneOwners } from "./store-gone";
import { pushBots } from "./mention";
// 服务端切点的入参与结果类型 (#612 P7, 设计 docs/design/workspace-mapping.md 第 5 节): 内核的默认实现是最里层的 core:, 插件切面包在外面; 契约 (subject / reach / 每字段种类) 在协议 AOP_POINTS, 链由切点运行时 aop.run 组 (server/src/aop/run.ts, #578 P1 #1168)
export type GrantCause = "revoke" | "end" | "prune" | "workspace" | "topic" | "handover"; // handover (#1899): 换令牌时吊销旧的, 授权留给 agent.grant.handover 搬到新令牌
export type PermAction = "room.see" | "ctx.see" | "agent.perms";
export type GrantPoints = AvatarPoints & ReplacePoints & TurnPoints & EvPoints & NoticePoints & DispatchPoints & AdvancePoints & LocalPoints & HandoffPoints & IdlePoints & HubPoints & TodoPoints & TopicPoints & ThreadPoints & ConvergePoints & VpsReachPoints & GithubPoints & ContextPoints & VcsReadPoints & VcsWritePoints & CodeReviewPoints & MailPoints & {
  // workspace: 颁发请求要不要同时接入工作区; 结果的 workspace 是挂上的 hxoa 连接令牌 id
  // 颁发前收窄权限 (#635): 只在自己对话里接活的产品 (Hark) 只留读与发 (发只用来归档每轮回复), 不收群消息, 谁能 @ 只有我; 插件可放宽或再收紧
  // 按产品选 Agent 适配器 (#1167): 产品间不同的行为 (会话走法, 权限收紧, 指南, messageId 前缀...) 都在适配器里, 调用方不按产品写分支
  "agent.adapter.resolve": { in: { product?: AgentProduct }; out: { adapter: AgentAdapter } };
  "agent.grant.scope": { in: { uid: string; kind: CtxGrant["kind"]; product?: AgentProduct; perms: CtxPerm[]; mention?: CtxMention; workspace: boolean; target?: CtxGrant["target"] }; out: { perms: CtxPerm[]; mention?: CtxMention } };
  "agent.grant.issue": { in: { uid: string; req: GrantReq; minted: Minted; now: number; workspace: boolean }; out: { grant: CtxGrant; token: string; workspace?: { tok: string }; workspaceReport?: CtxWsItem[] } };
  // pending: 关联的代码权限没收回成 (hxoad 离线), 等它在线补删
  "agent.grant.revoke": { in: { grant: CtxGrant; cause: GrantCause }; out: { revoked: boolean; pending?: boolean } };
  // 网页指引里 ctx 登录之后还要给的登录段 (如 hxoa), 按外接令牌明文现算, 不落库; vars 给代发接入说明的模板变量 (如 hxoaBase / hxoaToken)
  "agent.grant.login": { in: { grant: CtxGrant; token: string }; out: { logins: string[]; vars?: Record<string, string> } };
  // 接入链接 (agent-setup 页) 被读取 (#653): client 是读取方的 User-Agent; 结果是记下的第一次读取时间, 经授权读接口下发给接入进度
  "agent.grant.open": { in: { grant: CtxGrant; client: string | null; now: number }; out: { opened?: number } };
  // 接入说明页的响应 (#657): title / text 缺省表示凭据无效; accept 是请求的 Accept 头
  "agent.setup.page": { in: { title?: string; text?: string; accept: string | null }; out: { status: number; type: string; body: string } };
  // 云 Agent 会话 (#612 P12, 设计第 7 节): 派活与重置; by 是操作人, base 是 AIOA 地址, version 是初始化提示当前版本
  "agent.session.dispatch": { in: { grant: CtxGrant; by: string; text: string; mode: DispatchMode; target?: SessionTarget; base: string; version: number; now: number }; out: AgentDispatched };
  "agent.session.reset": { in: { grant: CtxGrant; by: string; base: string; version: number; now: number }; out: AgentSessionReset };
  // 发到云 Agent 网关: uid 是颁发人, 网关要是他的; 有 projectId 发到那个对话, 只有 accountId 先新开对话 (标题 title), 都没有发到 Agent 当前对话
  // media 是随消息带的图片 (#691, base64), 网关不认时忽略, 读不到的已在 text 里留了占位
  "agent.session.send": { in: { uid: string; gateway: string; agentId: string; accountId?: string; projectId?: string; title: string; text: string; media?: CloudAgentSendMedia[]; bridge?: boolean }; out: { accountId?: string; projectId?: string; messageId?: string } };
  // 派活闭环 (#612 P11, 设计第 8 节): 群里 @ 外接令牌说 "做 #N"; handled 为假时照普通 @ 送达
  "workspace.dispatch": { in: { grant: CtxGrant; channel: string; seq: number; by: string; issue: number; mode: DispatchMode; text: string; now: number }; out: { handled: boolean } };
  // 第一次给网关接入的云 Agent 派活: 它在颁发人哪个网关的哪个 Agent 上
  "agent.session.target": { in: { grant: CtxGrant }; out: { target?: SessionTarget } };
  // 自动接入 (#645 #693): 选了网关账号的接入, 把整段接入语 (prompt) 发给 target; uid 是接入人, name 是 Agent 名称 (对话标题);
  // grant 是外接令牌 (本地 Agent 与用户触发), key 是定时巡群的群密钥所在; 结果是送到的对话, 之后派活进同一个对话
  // 接入弹窗的任务模板 (#705): uid 是打开弹窗的人, channel 是群, templates 是实例设置 connectTemplates 或仓库自带的 agent-templates.json; 插件可按群或按人增删改
  "agent.connect.templates": { in: { uid: string; channel: string; templates: AgentTemplate[] }; out: { templates: AgentTemplate[] } };
  "agent.connect.deliver": { in: { uid: string; name: string; target: CtxGrantTarget; prompt: string; grant?: CtxGrant; key?: { channel: string; keyId: string } }; out: { accountId?: string; projectId?: string } };
  // 网关回复落定 (#641): 转进绑定这个会话的授权所在的群归档; sent 是转了几条
  // @ 投递状态 (#661): 某群第 seq 条消息 @ 到的外接令牌 id 送没送到; by 是发消息的人 (只有他能查)
  "agent.mention.status": { in: { id: string; channel: string; seq: number; by: string }; out: MentionDelivery };
  // Agent 模式 (#672): 只读 / 桥接 / 读写; 两端右栏, 候选与临时对话的标签, 能不能被 @ 都按它
  // 桥接 Agent 重置 (#811): by 是操作人, base 是 AIOA 地址; core 换令牌, 同一网关账号新开对话重发接入语, 送到才落库
  "agent.bridge.reset": { in: { grant: CtxGrant; by: string; base: string; now: number }; out: { grant: CtxGrant } };
  "agent.grant.mode": { in: { grant: CtxGrant }; out: { mode: CtxAgentMode } };
  // 桥接 (#672): 群里 @ 经网关接入的 Agent, 以接入人身份经网关转给它; by 是发消息的人, text 是群消息正文; handled 为假时照 listen 送达
  // files 是要一起转过去的附件 (#691): 这条消息与它直接引用的那条带的; core 只转其中的图片
  // fresh (#819): 这一回合进新对话 (工作流的 "新开对话"), 接了账号时才行
  "agent.mention.forward": { in: { grant: CtxGrant; channel: string; seq: number; by: string; text: string; files?: FileRef[]; fresh?: boolean }; out: { handled: boolean; messageId?: string } };
  // 补充 (#778): 人引用了一条消息 (ref) 没 @ 这把令牌, 算不算给它的补充; mentioned 是被引用那条 @ 了它, own 是那条就是它发的, hop 是这条的接力层数
  // core: hop 为 0 且 (mentioned 或 own); 算补充的再走 agent.mention.forward 转过去 (正文标 "补充"), 插件可放宽或收紧 (如只认它自己的回复)
  "agent.mention.supplement": { in: { grant: CtxGrant; channel: string; seq: number; by: string; hop: number; ref: { seq: number; mentioned: boolean; own: boolean } }; out: { supplement: boolean } };
  // 新 @ 并进上一回合 (#827): 没有引用链可接时, turn 是本 Agent 在本群上一回合 (卡的去重键里那条 seq); running 是这条 @ 发出时它还在跑 (卡进行中或落定晚于这条),
  // reset 是两者之间重置过接入 (#811); core: hop 为 0 且 running 且没 reset 才并进 turn (时间线插一条), 否则另开一回合
  "agent.turn.merge": { in: { grant: CtxGrant; channel: string; seq: number; by: string; hop: number; turn: number; running: boolean; reset: boolean }; out: { merge: boolean } };
  // 定时巡群被 @ (#752, aop.md 第 4 节, 盘点 H7): 人发的消息 @ 了本群的定时巡群 Agent; title 是任务标题, prompt 是渲染好的转发正文 (提示词 agent-patrol-mention); handled 为真时这条记为已处理, 下一轮 next 不再给
  // 设计第 4 节的核心切点 (#1168 第 2 块, 契约在协议 aop-points-core.ts): 入库前, @ 解析, 触发, 推送判定与送达, Agent 种类, 撤回墓碑; sync 的经 aop.runSync
  "message.beforeSave": { in: { ev: Envelope; uid?: string; channel?: string }; out: { ev: Envelope | null } };
  "agent.mention.parse": { in: { grant: CtxGrant; room: string; sender: SourceRef; mentions: string[]; ref: Envelope | null; cause?: number }; out: { mentions: string[]; hop: number } };
  "message.mention.text": { in: { room: string; source: SourceRef; text: string; mentions: string[]; people: MentionCandidate[] }; out: { text: string; mentions: string[] } };
  // 提示词特化模型 (#1780): 一份提示词在某个模型下的生效正文
  "prompt.model": { in: { id: PromptId; model: string }; out: { text: string } };
  "agent.trigger.fire": { in: { grant: CtxGrant; room: string; seq: number; ev: Envelope }; out: { fire: boolean } };
  "push.decide": { in: { ev: Envelope; uid: string; channel?: string; kind: string }; out: { action: RuleAction; channels: DeliveryChannel[]; rule?: string; merged?: number; reason?: string } };
  "push.deliver": { in: { uid: string; seq: number; count: number; title: string; body: string; urgent: boolean; channels: DeliveryChannel[] }; out: { via: string[] } };
  "agent.kinds": { in: { uid: string; channel: string }; out: { kinds: Record<AgentKind, AgentKindInfo>; featured: AgentFeatured } };
  "msg.recall": { in: { ev: Envelope; by?: string; mode: DeleteMode; channel?: string }; out: { title: string } };
  // 收信 (#1408, 契约在协议 aop-points-core.ts): core: 写邮件群 ev 与 R2 原文; 索引, 去重转发与规则由切面做
  "ingest.mail": { in: { input: MailInput; via: MailVia; dedupe: string | null; by?: string; owner?: boolean }; out: { id: string; delivered: number; channel?: string; fresh: boolean; same?: boolean } };
  // 权限判定 (H10, #1168 第 3 块, 同步): 非 core 切面只能收紧, 调用方经 server/src/perm.ts 的 permCheck 把结果与 core 取与
  "perm.check": { in: { uid: string; owner?: boolean; action: PermAction; channel?: string; scope?: CtxScope; kind?: AgentKind; perms?: readonly CtxPerm[] }; out: { allowed: boolean; reason?: string } };
  // 部署能力表 (#1480): 部署页与 CF 专属功能按它开关
  "deploy.caps": { in: { target: DeployTarget; has: DeployHas }; out: DeployCaps };
  // Agent 能力 op 的 run 段 (#1042, 契约 op.*.run 在协议 aop-points-op.ts): 外接令牌与群密钥的路由都经 runOp (server/src/aop/op.ts)
  [op: AopOpPoint]: { in: OpRunIn; out: { res: Response } };
  "agent.trigger.deliver": { in: { agent: ChatAgent; channel: string; seq: number; by: string; text: string; title: string; prompt: string }; out: { handled: boolean } };
  // 它对转发的回复以它的身份发回原群并引用 seq (#687): 一回合一张回合卡, step 是这次怎么改卡 (协议 TurnStep: 接部件, 换附件占位, 定稿); ok 为假时 text 是出错原因
  "agent.mention.reply": { in: { grant: CtxGrant; channel: string; seq: number; ok: boolean; step: TurnStep; text?: string }; out: { posted: boolean } };
  // 桥接 Agent 在群里的工作状态 (#681): rows 是它在这个群最近的转发记录; 结果并进在线状态的 typing, until 是客户端留到什么时候; 没有 work 就不显示
  "agent.mention.work": { in: { grant: CtxGrant; channel: string; rows: CtxBridgeRow[]; now: number; facts: TurnFacts }; out: { work?: CtxWork; until?: number } };
  // 网关接入的 Agent 连不连得上 (#861): 右栏与成员页按协议 ctxOnlineOf 判在线 · 待命 / 离线带原因; core 不认识网关, 给空 (离线)
  "agent.gateway.online": { in: { grant: CtxGrant; channel: string; now: number }; out: { reach?: CtxReach } };
  // 回合卡的完整执行记录 (#712): by 是要看的人, mid 是这回合转发的网关消息 id, allowed 是 core 按 "接入人或能 @ 它" 算的; 插件可改 allowed (放宽或收紧) 或给 items; denied 为真时 403; session (#723): 这个群的上游对话 (范围令牌每群一个), 没有时按 grant.target
  "agent.turn.record": { in: { grant: CtxGrant; channel: string; seq: number; by: string; mid: string; allowed: boolean; limit: number; session?: { accountId: string; projectId: string } }; out: { items?: TurnRecordItem[]; note?: string; denied?: boolean } };
  // 桥接调度 (#723): 这条 @ 现在转不转; busy 是占着坑位的群 (有等回调的转发), queue 是排着队的群 (先来先到), slots 是坑位数; 不放行就排队, 坑位空出来再问
  // 跨群读防泄漏 (#723): tasks 是这次读为哪些群的任务 (空 = 颁发人的私下任务), rooms 是范围内候选群; 结果放行的群与拦下的原因
  "agent.read.guard": { in: { grant: CtxGrant; tasks: string[]; rooms: string[] }; out: { rooms: string[]; denied: { room: string; reason: string }[] } };
  // 议题范围 (#844): 只在议题里接入的令牌能读哪些议题, 能不能读群流; core 只它那个议题, 不读群流 (协议 ctxTopicReachCore)
  "agent.topic.reach": { in: { grant: CtxGrant; topic: Topic }; out: CtxTopicReach };
  // 议题里 @ 调去别的议题的桥接 Agent (#2075): spoke 是它在这个议题发过言, idle 是它哪儿都没在跑; core 两者都真才跟回来 (协议 ctxTopicFollowCore)
  "agent.topic.follow": { in: { grant: CtxGrant; topic: Topic; by: string; spoke: boolean; idle: boolean }; out: { follow: boolean } };
  // 外接令牌开 / 改 / 结议题 (#862): mine 是议题里有消息 @ 了它; core: 有 send 放行, 只读的只能改 @ 过它的议题的卡且不改状态 (协议 ctxTopicWriteCore)
  "agent.topic.write": { in: { grant: CtxGrant; room: string; op: TopicWriteOp; topic?: Topic; patch?: TopicPatch; mine: boolean }; out: { allow: boolean } };
  // 结议题时议题里的 Agent 删除或回到群里 (#881): issuer 是接入人在操作, owner 是群主; core 只放行这两者 (协议 topicReleaseCore)
  "agent.topic.release": { in: { grant: CtxGrant; by: string; topic: number; action: TopicAgentRelease; issuer: boolean; owner: boolean }; out: { allow: boolean; reason?: string } };
  "agent.bridge.admit": { in: { grant: CtxGrant } & BridgeAdmitIn; out: BridgeAdmitOut };
  // 落定后放行在忙时拦下的 Agent @ (#2350 P4): keep 是有新内容的, text 是合成的一条; core 协议 nudgeCore
  "agent.mention.nudge": { in: { grant: CtxGrant; channel: string; seq: number; items: NudgeItem[] }; out: { keep: number[]; text: string } };
  "agent.reply.archive": { in: { uid: string; gateway: string; accountId: string; projectId: string; text: string; status: string }; out: { sent: number } };
  // 用户工作流 (#819): run.start 开一次运行并推进到第一个要等的地方; step.dispatch 派一个 Agent 步骤 (core 以 "工作流 <名字>" 在群里 @ 它), 回 @ 那条的 seq; step.done 回合落定后取这一步的输出
  "workflow.run.start": { in: { flow: Flow; trigger: FlowTriggerInfo; now: number }; out: { run?: FlowRun; error?: string } };
  "workflow.step.dispatch": { in: { run: FlowRun; flow: Flow; node: string; agent: string; text: string; session: FlowSession }; out: { seq?: number; error?: string } };
  "workflow.step.done": { in: { run: FlowRun; node: string; state: "done" | "error"; text: string }; out: { ok: boolean; output: string } };
  // 契约登记在协议 AOP_POINTS, core: 在 server/src/workflow/flow-points.ts: 关键词触发怎么匹配, 判断选哪个出口, 等我确认的卡 (发与换状态) 与谁能放行, 发到群, 节点库种类
  "workflow.trigger.match": { in: { flow: Flow; channel: string; seq: number; by: string; text: string }; out: { hit: boolean } };
  "workflow.judge.exit": { in: { run: FlowRun; node: string; spec: Extract<FlowSpec, { kind: "judge" }>; input: string }; out: { exit: string } };
  "workflow.confirm.card": { in: { run: FlowRun; flow: Flow; node: string; confirm: FlowConfirm }; out: { seq?: number } };
  "workflow.confirm.answer": { in: { run: FlowRun; flow: Flow; by: string; act: FlowRunAct }; out: { allowed: boolean; reason?: string } };
  "workflow.post.send": { in: { run: FlowRun; flow: Flow; node: string; text: string }; out: { seq?: number } };
  "workflow.node.kinds": { in: { uid: string; channel: string; kinds: FlowKindInfo[] }; out: { kinds: FlowKindInfo[] } };
  // 进度卡换内容: (卡片, 事件) → 新卡片
  // 它在本群做什么 (#779): 本群在读的外接令牌各过一次, 结果随 GET /chats/{channel}/ctx 的 card 下发, 两端胶囊弹层与右栏读它; core 没有, 管进度卡的插件给最新一张未完成的, 没有卡时可给它此刻的进度 (#807)
  "agent.work.card": { in: { grant: CtxGrant; channel: string }; out: { card?: ProgressCard; progress?: AgentProgress } };
  "workspace.card.update": { in: { card: ProgressCard; event: ProgressEvent }; out: ProgressCard };
  // 代码托管的 PR 打开 / 推了新提交 (synced) / 重开 / 合入 / 关掉 (GitHub 插件收到 webhook 后过这里); users 是收这个仓库事件的账号; head / base 是提交 sha, baseRef 是目标分支, author 是 PR 作者登录名; cards 是改了几张卡
  "vcs.pr.event": { in: { users: string[]; repo: string; action: "opened" | "synced" | "reopened" | "merged" | "closed"; number: number; url: string; title: string; body: string; branch: string; head: string; base: string; baseRef: string; draft: boolean; author: string; at: number }; out: { cards: number } };
  // 读某账号看得到的 issue 标题与地址 (卡片头); 找不到或不止一个仓库有这个号时为空
  "vcs.issue.read": { in: { uid: string; number: number }; out: { title?: string; url?: string; repo?: string } };
  // 代码托管数据有没有新鲜的镜像 (#1405 P3): core: 不知道 = 不新鲜, CF 照旧同步
  "vcs.mirror.fresh": { in: { uid: string }; out: { fresh: boolean; at?: number } };
  // 注入 Agent 上下文的工作区 (#700): channel 定位群 (没有时按 grant 的范围), grant 是看的 Agent; token 是外接令牌明文, 只在接入说明与网页指引有, 切面用它解出各自连接令牌
  // mint: 要发给这个 Agent 的初始化 (网页指引, 派活会话的初始化提示), 授权颁发后才加的绑定补发连接令牌, 新令牌的明文放进结果; 群里 @ 转发不铸 (#854)
  // 接入 Agent 的头像 (#711): 本群在读的外接令牌与定时巡群各过一次, 结果随 GET /chats/{channel}/ctx 下发, 两端只画它; grant / sourceId 告诉切面是哪个
  "agent.face": { in: AgentFaceInput & { grant?: CtxGrant; sourceId?: string }; out: AgentFace };
  // 第一次接入时给自己生成头像: 结果的 seed 存进令牌 (头像种子, 两端按协议 animeAvatarIndex 选一张内置二次元头像), avatar 是现成的图 id; 用户设过图的不调; 都不给就不生成
  "agent.face.generate": { in: { grant: CtxGrant; now: number }; out: { seed?: string; avatar?: string } };
  // 谁能改接入 Agent 的名字与头像: by 是操作人; 结果随在读名单的 canEdit 下发, PATCH 只改名字与头像时也按它放行
  "agent.grant.profile": { in: { grant: CtxGrant; by: string }; out: { editable: boolean } };
  // 在线重配 (#1212): 颁发人改一把已接入令牌的范围或权限 (调用方已确认 by 是颁发人本人的登录会话, 令牌, key 到不了); core: 新范围要 by 看得到, 议题要在那个群; 插件可再收紧 (如不许放到本工作区)
  "agent.grant.reconfigure": { in: { grant: CtxGrant; by: string; scope?: CtxScope; perms?: CtxPerm[] }; out: { allow: boolean; reason?: string } };
  "agent.grant.delegate": { in: { caller: CtxGrant; grant: CtxGrant; scope?: CtxScope; perms?: CtxPerm[] }; out: { allow: boolean; reason?: string } };
  "workspace.context": { in: { grant?: CtxGrant; channel?: string; token?: string; mint?: boolean }; out: { list: WsContext[] } };
  // 外接令牌列出它能用的工作区 (#749, GET /ctx/workspaces): token 是外接令牌明文 (解出或封存连接令牌), prompt 是要带连接提示词的那项的 HXOA_PROFILE; core: 空
  "agent.workspaces": { in: { grant: CtxGrant; token: string; prompt?: string }; out: AgentWsList };
  // 列工作区前要读的各台状态 (#1590): Worker 代取后交回 Hub 重放; 带 done 时是 Worker 代做完的收回 / 补标结果 (#1673), 只记账; core: 空, hxoa 插件按来源列各台 /state
  "agent.workspaces.prefetch": { in: { grant: CtxGrant; done?: GwDone[] }; out: { fetch: GwFetch[] } };
  // 开通工作区 (#1212): 每个切面先 next 再补自己的核验项, core: 空; 转授 (#1726): hxoa 写直授表, core: 409 (两个 core 在 workspaces.ts)
  "agent.workspace.provision": { in: { grant: CtxGrant; token: string; req: CtxProvisionReq; base: string }; out: CtxProvisioned };
  "agent.workspace.grant": { in: { grant: CtxGrant; token: string; req: CtxWsGrantReq }; out: CtxWsGranted };
  // 换令牌 (#1899): 旧令牌的授权跟到新令牌, 没有 to 只清旧的; core: 不搬 (workspaces.ts)
  "agent.grant.handover": { in: { from: CtxGrant; to?: CtxGrant }; out: { carried: string[] } };
  "agent.workspace.check": { in: { grant: CtxGrant; check: CtxWsCheck }; out: { grant: CtxGrant } };
  // Bot 工作面板 (#1115 P3): 外接 Agent 的处理中状态变了, 顺带推给能直连的总览源; core: 空, hxoa 插件推给交过总览公钥的 hxoad
  "overview.event.forward": { in: { events: OverviewEvent[] }; out: void };
  // 议题 (#830, 入参与结果契约登记在协议 aop.ts 的 AOP_POINTS, core: 在 server/src/topic/points.ts)
  // 触发包的前文: topic 是触发所在的议题, count 是条数; core: 在议题里给议题内最近 count 条, 否则群流前 count 条
  "agent.context.compose": { in: { grant: CtxGrant; room: string; seq: number; topic?: Topic; repo?: string; count: number }; out: { context: Envelope[]; topic?: Topic; repo?: string } };
  // 开议题时从群流收哪些消息: msgs 是候选 (升序), anchor / quote / seqs 是请求给的起点, 引用与勾选
  "topic.anchor.collect": { in: { room: string; by: string; msgs: TopicCandidate[]; anchor?: number; quote?: number; seqs?: number[] }; out: TopicAnchor };
  "topic.conclusion.card": { in: { topic: Topic; conclusion: string; by: string }; out: { title: string; text: string; refs: number[] } };
  "topic.list.order": { in: { room: string; viewer: string; all: boolean; topics: Topic[] }; out: { topics: Topic[] } };
  // 议题#号 引用 (#1782): topics 是按号查到的, core 只留看的人读得到的群里的; fix (#2104): 机器人正文光秃 #号 是本群议题的落库前改写成 议题#N
  "topic.ref.resolve": { in: { viewer: string; topics: Topic[] }; out: { refs: TopicRef[] } };
  "topic.ref.fix": { in: { room: string; source: SourceRef; text: string }; out: { text: string; fixed: number[] } };
  // 群 / 项目继承的 Git 仓库 (#845, 契约登记在协议 AOP_POINTS, core: 在 server/src/repo/points.ts): core: 不给, hxoa 插件按映射给
  "repo.inherit": { in: { place: MappingPlace }; out: { repo?: RepoRef } };
  // 按账号调网关被拒 (#861): attempt 是第几次换 IP, error 是上游原话; retry 为真时同一请求再发一次, error 是换 IP 自己失败的原因
  // waitMs (#1053): 换完先等多久再重发, 新出口要几秒才通; core: 3 秒起每次翻倍封顶 30 秒 (cloudAgentRotateWait)
  "cloud-agent.forbidden.retry": { in: { uid: string; gateway: string; accountId: string; attempt: number; error: string }; out: { retry: boolean; error?: string; waitMs?: number } };
  // 网关投 run.failed (#1055): reason 是网关的原因, error 是原话; core: 协议 cloudRunFailOf 映成派活状态的 reason 与回合卡那一行
  "cloud-agent.run.fail": { in: { uid: string; gateway: string; replyTo: string; reason: CloudRunFailReason; error: string; quota?: CtxOpQuota }; out: { reason: CtxOpReason; text: string } };
  // 插件数据交主人 VPS 存 (#1441, 类型在 feed-store.ts): core 回 503, hxoa 插件转一台 hxoad 的 pstore 永久命名空间
  "store.vps.call": { in: { uid: string; ns: string; req: VpsStoreReq }; out: VpsStoreRes };
  // CF 计量小时桶归档 (#1504): hours 是收完的小时按入口合计, prune 要删的 UTC 日; core 经 store.vps.call 写 aioa.cf_meter, skip 是没存的原因
  "cf.meter.archive": { in: { uid: string; now: number; hours: CfEpHour[]; prune: string[] }; out: { n: number; pruned: number; skip?: string } };
  // CF 额度页按接口 (#1504): core 读 Hub 内存计量 + VPS 归档, VPS 不在线只回今天
  "cf.endpoints.read": { in: { uid: string; days: CfEpDays; now: number }; out: { report: CfEndpoints } };
  // 桥接回合交给账号在线的机器盯 (#1407): url / token 是 BotArk 会话, 指纹变了经 hook 回调 (body 作底); by 是接手的连接, core 不接 (留在 CF 轮询)
  "cloud-agent.bridge.watch": { in: { uid: string; id: string; url: string; token: string; until: number; hook: { url: string; id: string; secret: string }; body: Record<string, unknown> }; out: { by?: string } };
  // 回合派生态存哪 (#1439): op 为 put / get / list / drop; by 是存下的连接, core 是 Hub 发送表, hxoa 插件交给在线的 hxoad
  "cloud-agent.runs.store": { in: RunsIn; out: RunsOut };
  // 自助接入与交接包 (#877, 契约登记在协议 AOP_POINTS, core: 在 server/src/ctx/register.ts)
  "agent.register.allow": { in: { parent: CtxGrant; req: CtxRegisterReq; now: number }; out: { allow: boolean; reason?: string; scope: CtxScope; perms: CtxPerm[]; mention?: CtxMention } };
  "agent.register.group": { in: { parent: CtxGrant; req: CtxRegisterReq }; out: { group: CtxAgentGroup } };
  // 自助接入后在目标群 room 说的一句 (#892 盲审): text 改文案, skip 为真不发
  "agent.register.notice": { in: { parent: CtxGrant; child: CtxGrant; group: CtxAgentGroup; room: string }; out: { text?: string; skip?: boolean } };
  "agent.handoff.save": { in: { grant: CtxGrant; patch: CtxHandoffPatch; now: number }; out: { handoff: CtxHandoff } };
  "agent.handoff.inject": { in: { grant: CtxGrant; handoff?: CtxHandoff; cause: HandoffCause; turns?: string[] }; out: { text: string } }; // turns (#2153): 替换时最近几回合要点
  // 工作区知识库 (#953): 来源列表与检索, core 在 ctx/kb.ts; rooms 是过了 agent.read.guard 后这把令牌能读的群
  "ws.knowledge.sources": { in: { grant: CtxGrant }; out: { sources: KbSourceInfo[] } };
  "ws.knowledge.search": { in: { grant: CtxGrant; q: string; sources: string[]; rooms: string[]; limit: number }; out: { hits: KbHit[]; repoOffline?: boolean } };
  // 群里的引用 (#953 第二切片): 正文里的 [kb:..] 按发消息的令牌核对, 结果挂进 data.kb
  "ws.knowledge.cite": { in: { grant: CtxGrant; room: string; cites: { source: string; ref: string }[] }; out: { refs: KbRef[] } };
  // 额度预警与同组切换 (#894, 契约登记在协议 AOP_POINTS, core: 在 server/src/ctx/quota-watch.ts): low 每次越过 threshold 调一次; switch 用完或回合失败时调, to 是接手的令牌 id
  "agent.quota.low": { in: { grant: CtxGrant; room: string; meter: CloudQuotaMeter; percent: number; threshold: number }; out: { text?: string; skip?: boolean } };
  "agent.quota.switch": { in: { grant: CtxGrant; room: string; cause: QuotaCause; task: string; candidates: QuotaCandidate[] }; out: { to?: string; text?: string; skip?: boolean } };
  // 表情反应 (#999, 契约登记在协议 AOP_POINTS, core: 在 server/src/reactions.ts): on 为真是贴; emoji 换表情, skip 拦下
  "message.reaction.set": { in: { room: string; seq: number; user: ReactionUser; emoji: string; on: boolean }; out: { skip?: boolean; emoji?: string } };
  // 外接令牌传文件 (#1033, 契约登记在协议 AOP_POINTS, core: 在 server/src/files/api.ts): skip 拦下, reason 回给 Agent
  "agent.file.upload": { in: { grant: CtxGrant; room: string; name: string; size: number; mime: string }; out: { skip?: boolean; reason?: string } };
  "agent.file.read": { in: { grant: CtxGrant; room: string; file: FileRef; seq?: number }; out: { skip?: boolean; reason?: string } };
  // 投票 (#1033 片8, 契约登记在协议 AOP_POINTS, core: 在 server/src/polls.ts): create 可改问题与选项, cast 可改选项 (空为撤回); skip 拦下
  "message.poll.create": { in: { room: string; user: ReactionUser; question: string; options: string[]; multi: boolean }; out: { skip?: boolean; question?: string; options?: string[]; multi?: boolean } };
  "message.poll.cast": { in: { room: string; seq: number; user: ReactionUser; choices: number[] }; out: { skip?: boolean; choices?: number[] } };
  // 消息编辑 (#1033 片6, 契约登记在协议 AOP_POINTS, core: 在 server/src/edit.ts): author 是 core 判的 "这条是他发的"; allow 为假 403, text 换正文
  "message.edit": { in: { room: string; seq: number; editor: string; author: boolean; old: string; text: string }; out: { allow: boolean; text?: string } };
  // 群内消息置顶 (#1033, 契约登记在协议 AOP_POINTS, core: 在 server/src/msg-pin/points.ts): allow 判谁能置顶 / 取消, list 可过滤或重排列表
  "msg.pin.allow": { in: MsgPinAllowIn; out: MsgPinAllowOut };
  "msg.pin.list": { in: { room: string; viewer: string; pins: MsgPin[] }; out: { pins: MsgPin[] } };
  // 群推送机器人发一条 (#718, 契约登记在协议 AOP_POINTS, core: 在 server/src/push-bot/points.ts)
  "bot.send": { in: { bot: SourceInfo; chat: string; payload: PushBotPayload }; out: PushBotSent };
  // 全局消息流 (#1033 片1, 契约登记在协议 AOP_POINTS, core: 在 server/src/ctx/stream.ts)
  // 订阅者是外接令牌 (grant) 或群密钥 (key, #1195) 之一; uid 是颁发人
  "ctx.stream.subscribe": { in: { uid: string; grant?: CtxGrant; key?: ChatAgentMe; filter: CtxStreamFilter; rooms: string[]; via: "ws" | "poll" }; out: { filter: CtxStreamFilter; deny?: string } };
  "ctx.relay.hosts": { in: { grant: CtxGrant; hosts: CtxRelayHost[] }; out: { hosts: CtxRelayHost[] } };
  "ctx.stream.match": { in: { uid: string; grant?: CtxGrant; key?: ChatAgentMe; filter: CtxStreamFilter; event: CtxStreamEvent }; out: { deliver: boolean; event?: CtxStreamEvent } };
  "ctx.stream.op": { in: { grant: CtxGrant; filter: CtxStreamFilter; op: CtxOpState }; out: { deliver: boolean; op?: CtxOpState } };
  "ctx.stream.ask": { in: { grant: CtxGrant; filter: CtxStreamFilter; uid: string; origin?: string; reply: CtxAskReply }; out: { deliver: boolean; reply?: CtxAskReply } };
  // 外接令牌读 CF 计量 (#1106, 契约登记在协议 AOP_POINTS, core: 在 server/src/ctx/cf.ts)
  "agent.cf.read": { in: { grant: CtxGrant; prev: boolean; now: number }; out: { report?: CtxCfReport; deny?: string } };
  // 按群调度统计 (#1159, 契约登记在协议 AOP_POINTS, core: 在 server/src/ctx/dispatch-stats.ts)
  "dispatch.stats.read": { in: { uid: string; since: number; now: number }; out: RoomDispatchStats };
  // 派活没接成的原因 (#1294, 契约登记在协议 AOP_POINTS, core: 在 server/src/ctx/dispatch-fail.ts)
  "dispatch.fail.classify": { in: { grant: CtxGrant; room: string; seq: number; reason: string; decline?: DispatchFailKind; said: string }; out: { kind?: DispatchFailKind; said: string } };
  // 回合回执与回执监听观测 (#1209, 契约登记在协议 AOP_POINTS, core: 在 server/src/ctx/receipt.ts 与 receipt-stats.ts); agent.turn.* 的类型在 turn-store.ts TurnPoints
  "receipt.stats.read": { in: { uid: string; since: number; now: number }; out: ReceiptStats };
  // 插件通用动作 (#1170, 契约登记在协议 AOP_POINTS, core: 在 server/src/plugins/api-actions.ts)
  "plugin.action.run": { in: { uid: string; plugin: string; action: string; write: boolean; args: Record<string, unknown> }; out: { status: number; body: unknown } };
};
export type WsContext = CtxWorkspace & { token?: string };
export type GrantPoint = keyof GrantPoints;
type In<P extends GrantPoint> = GrantPoints[P]["in"];
type Out<P extends GrantPoint> = GrantPoints[P]["out"];
export type OpRunIn = { op: string; method: string; path: string; uid?: string; key?: string; grant?: CtxGrant; req: Request };
// 同步切点 (协议 sync 为真) 上切面与 next 都同步返回, 其余返回 Promise
type Ret<P extends GrantPoint, T> = P extends AopSyncPointId ? T : Promise<T>;
export type Next<P extends GrantPoint> = (input?: In<P>) => Ret<P, Out<P>>;
// jp 里宿主另给 self (插件 id 与启用人), subject (主体账号), signal (超时)
export type Advice<S, P extends GrantPoint> = (svc: S, jp: { point: P; input: In<P> } & Partial<AopJp>, next: Next<P>, ctx: PluginContext) => Ret<P, Out<P>>;
export type GrantAdvices<S> = { [P in GrantPoint]?: Advice<S, P> };
// 宿主绑好服务与上下文的一层切面; uid 是启用它的账号, via 是经哪种 reach 进的链, seg 是来源段 (0 是主体)
export type BoundAdvice<P extends GrantPoint> = AspectMeta & { plugin: string; uid?: string; via?: readonly AopReach[]; seg?: number; run: (input: In<P>, next: Next<P>, jp?: AopJp) => Ret<P, Out<P>> };

const SCOPE = "agent.grant.scope";
const ADAPTER = "agent.adapter.resolve";
const ISSUE = "agent.grant.issue";
const REVOKE = "agent.grant.revoke";
const LOGIN = "agent.grant.login";
const OPEN = "agent.grant.open";
const PAGE = "agent.setup.page";
const MARKDOWN = "text/markdown; charset=utf-8";
// 浏览器不直接显示 text/markdown, 同一份正文换成纯文本给它
const PLAIN = "text/plain; charset=utf-8";
const PAGE_GONE = "# 接入链接无效\n\n链接已被吊销或过期。请主人在群里重新接入一次。\n";
const DISPATCH = "agent.session.dispatch";
const RESET = "agent.session.reset";
const SEND = "agent.session.send";
const WORK = "workspace.dispatch";
const TARGET = "agent.session.target";
const ARCHIVE = "agent.reply.archive";
const DELIVER = "agent.connect.deliver";
const TEMPLATES = "agent.connect.templates";
const STATUS = "agent.mention.status";
const FORWARD = "agent.mention.forward";
const SUPPLEMENT = "agent.mention.supplement";
const MERGE = "agent.turn.merge";
const MODE = "agent.grant.mode";
const BRIDGE_RESET = "agent.bridge.reset";
const TRIGGER_DELIVER = "agent.trigger.deliver";
const REPLY = "agent.mention.reply";
const BUSY = "agent.mention.work";
const ONLINE = "agent.gateway.online";
const RECORD = "agent.turn.record";
const ADMIT = "agent.bridge.admit";
const GUARD = "agent.read.guard";
const CARD = "workspace.card.update";
const WORK_CARD = "agent.work.card";
const PR = "vcs.pr.event";
const ISSUE_READ = "vcs.issue.read";
const MIRROR_FRESH = "vcs.mirror.fresh";
const RETRY = "cloud-agent.forbidden.retry";
const RUN_FAIL = "cloud-agent.run.fail";
const BRIDGE_WATCH = "cloud-agent.bridge.watch";
const TURN_STEPS = "agent.turn.steps";
const RUNS_STORE = "cloud-agent.runs.store";
const WS_CTX = "workspace.context";
const AGENT_WS = "agent.workspaces";
const AGENT_WS_PREFETCH = "agent.workspaces.prefetch";
const OV_FWD = "overview.event.forward";
const FACE = "agent.face";
const FACE_GEN = "agent.face.generate";
const PROFILE = "agent.grant.profile";
const RECONFIGURE = "agent.grant.reconfigure";
const conflict = (t: string) => async (): Promise<never> => {
  throw new ApiFail(409, CODE_CONFLICT, t);
};
/** 按产品选 Agent 适配器 (#1167): core: 查协议内置登记表 (agentAdapterOf), 没登记的给 Base; 插件 around 认领自己的产品 (p === mine ? 我的 : next()) 或包住已有的实现。 */
export const adapterFor = async (core: Core, product: AgentProduct | undefined): Promise<AgentAdapter> => (await aop.run(core, ADAPTER, { product }, async (y) => ({ adapter: agentAdapterOf(y.product) }))).adapter;
/** 颁发前的权限: core: 按产品适配器的 grantScope 收紧 (Hark: 手动贴只留读与归档用的发, 只有我能 @; 接了网关账号 (#640) 是桥接 (#672), 只留读, 群里谁都能 @); 其余原样。 */
export const grantScope = (core: Core, x: In<typeof SCOPE>) => aop.run(core, SCOPE, x, async (y) => (await adapterFor(core, y.product)).grantScope(y));
/** 颁发: core: 只落外接令牌。 */
export const issueGrant = (core: Core, input: In<typeof ISSUE>) => aop.run(core, ISSUE, input, async (x) => { const out = core.ctx.store.add(x.uid, x.req, x.minted, x.now); return pushBots(core, [out.grant]), out; }); // 派活颁令牌: 各端就地换在读 (#1913)

/** 吊销的唯一入口 (令牌页, Agent 自己结束, 每天清理, 群信息工作区段): core: 删外接令牌并放掉它的监听。 */
export async function revokeGrant(core: Core, grant: CtxGrant, cause: GrantCause) {
  const out = await aop.run(core, REVOKE, { grant, cause }, async (x) => {
    const revoked = core.ctx.store.revoke(x.grant.uid, x.grant.id);
    if (revoked) core.ctx.revoked(x.grant.id), pushBots(core, [x.grant]); // 收回: 各端就地换在读 (#1913)
    return { revoked };
  });
  // 释放回未使用 (#906): 尽力而为, 不挡吊销; 颁发失败收回 (workspace) 不算释放。动态导入免得与 dispatch.ts 互相引用
  if (out.revoked && cause !== "workspace" && grant.target)
    await aop.run(core, "ctx.dispatch.unplace", { grant }, async (y) => (await import("./dispatch")).unplaceCore(core)(y)).catch(() => null);
  return out;
}

/** 每天清理: 过期的逐把走吊销切点 (关联的一起清), 再清已不在的令牌的触发记录; 返回删了几把。 */
export async function pruneGrants(core: Core, now = Date.now()): Promise<number> {
  let n = 0;
  for (const g of core.ctx.store.expired(now)) if ((await revokeGrant(core, g, "prune")).revoked) n++;
  n += core.ctx.store.prune(now);
  // 落定时记下的回执判定与收回令牌的颁发人 (#1736 二期) 同转发行 7 天留存
  pruneReceiptDue(core.ctx.store.sql, now), pruneGoneOwners(core.ctx.store.sql, now);
  return n;
}

export const grantLogins = (core: Core, grant: CtxGrant, token: string) => aop.run(core, LOGIN, { grant, token }, async () => ({ logins: [] }));

/** 接入链接被读取 (#653): core: 记下第一次读取的时间 (只写一次)。 */
export const grantOpen = (core: Core, x: In<typeof OPEN>) => aop.run(core, OPEN, x, async (y) => ({ opened: core.ctx.store.open(y.grant, y.now) }));

/** 接入说明页 (#657): core: 200 出 Markdown 正文, 无效 404; Accept 带 text/html 时同一份正文用纯文本, 不渲染 HTML。 */
export const setupPage = (core: Core, x: In<typeof PAGE>) => aop.run(core, PAGE, x, async (y) => ({ status: y.text ? 200 : 404, type: y.accept?.includes("text/html") ? PLAIN : MARKDOWN, body: y.text ? `# ${y.title ?? ""}\n\n${y.text}\n` : PAGE_GONE }));

type Defaulted<P extends GrantPoint, K extends keyof In<P>> = Omit<In<P>, K> & Partial<Pick<In<P>, K>>;

/** 派活 (P11 调): core: 没有会话层, 409; 模式默认继续当前会话, 版本默认协议的初始化提示版本。 */
export const dispatchSession = (core: Core, x: Defaulted<typeof DISPATCH, "mode" | "version" | "now">) => aop.run(core, DISPATCH, { mode: DISPATCH_MODE_DEFAULT, version: AGENT_INIT_VERSION, now: Date.now(), ...x }, conflict(ERR_CTX_NO_SESSION));

/** 重置会话: core: 没有会话层, 409。 */
export const resetAgentSession = (core: Core, x: Defaulted<typeof RESET, "version" | "now">) => aop.run(core, RESET, { version: AGENT_INIT_VERSION, now: Date.now(), ...x }, conflict(ERR_CTX_NO_SESSION));

/** 发到网关: core: 没有接上网关, 409。 */
export const sendSession = (core: Core, x: In<typeof SEND>) => aop.run(core, SEND, x, conflict(ERR_CTX_NO_GATEWAY));

/** 自动接入: core 经 agent.session.send 发到目标账号的新对话 (标题 "接入 <名称>"), 外接令牌与群密钥同一条路。 */
export const deliverConnect = (core: Core, x: In<typeof DELIVER>) =>
  aop.run(core, DELIVER, x, async ({ uid, name, target: t, prompt }) => {
    const out = await sendSession(core, { uid, gateway: t.gateway, agentId: t.agentId, ...(t.accountId ? { accountId: t.accountId } : {}), ...(t.projectId ? { projectId: t.projectId } : {}), title: connectDeliverTitle(name), text: prompt });
    return { ...(out.accountId ? { accountId: out.accountId } : {}), ...(out.projectId ? { projectId: out.projectId } : {}) };
  });

/** 接入说明送不到: 上游 402 / 429 (额度用完, 限流) 原样带回状态码 (#1158), 调度方据此立刻换人; 其余记 502。 */
export const deliverFail = (e: unknown) => new ApiFail(e instanceof ApiFail && QUOTA_STATUSES.includes(e.status) ? e.status : 502, "gateway", `${ERR_CTX_DELIVER}: ${e instanceof Error ? e.message : String(e)}`);

/** 任务模板 (#705): core 原样给入参里的清单。 */
export const connectTemplates = (core: Core, x: In<typeof TEMPLATES>) => aop.run(core, TEMPLATES, x, async (y) => ({ templates: y.templates }));

/** 群里 @ 派活 (P11): core: 不接, 照普通 @ 送达。 */
export const dispatchMention = (core: Core, x: In<typeof WORK>) => aop.run(core, WORK, x, async () => ({ handled: false }));

/** 第一次派活的网关目标: core: 不知道。 */
// core: 接入时选了网关账号 (#640) 就用它; 没选交给插件 (同名匹配)
export const sessionTarget = (core: Core, x: In<typeof TARGET>) => aop.run(core, TARGET, x, async (y) => (y.grant.target ? { target: y.grant.target } : {}));

/** 网关回复归档进群 (#641): core 不转群 (由管会话的插件 hxoa 找到授权后发)。 */
export const replyArchive = (core: Core, x: In<typeof ARCHIVE>) => aop.run(core, ARCHIVE, x, async () => ({ sent: 0 }));

/** @ 投递状态: id 带 agent: 的是定时巡群 (#752), core 按处理游标算 (api-agent-next pollStatus); 外接令牌 core 按令牌在不在, 接没接入, 收不收 @, 谁能 @ 与送达记录算 (CtxService.status); 插件可换说法或按自己的通道给状态。 */
export const mentionStatus = (core: Core, x: In<typeof STATUS>) => aop.run(core, STATUS, x, async (y) => (y.id.startsWith(MENTION_AGENT_PREFIX) ? await pollStatus(core, y) : core.ctx.status(y)));

/** 切点 agent.face (#711): core 是协议 agentFace (设的图 > 单独展示的产品 > 兜底), 再补上 avatar.resolve 算好的 shown (#2123)。 */
export const resolveFace = (core: Core, x: In<typeof FACE>) => aop.run(core, FACE, x, async (y) => withShown(core, y, agentFace(y)));

/** 切点 agent.face.generate: core 按令牌 id 与接入时间出一个二次元头像种子 (协议 animeSeedOf)。 */
export const generateFace = (core: Core, x: In<typeof FACE_GEN>) => aop.run(core, FACE_GEN, x, async (y) => ({ seed: animeSeedOf(y.grant.id, y.now) }));

/** 切点 agent.grant.profile: core 只有颁发令牌的人 (创建者) 能改名字与头像; 插件可放宽 (如群主) 或收紧。 */
export const grantProfile = (core: Core, x: In<typeof PROFILE>) => aop.run(core, PROFILE, x, async (y) => ({ editable: y.by === y.grant.uid }));

/** 切点 agent.grant.reconfigure (#1212): core 只认颁发人本人, 新范围他要看得到 (同颁发), 议题范围的议题要在那个群。 */
export const grantReconfigure = (core: Core, x: In<typeof RECONFIGURE>) =>
  aop.run(core, RECONFIGURE, x, async (y) => {
    if (y.by !== y.grant.uid) return { allow: false, reason: ERR_RECONFIGURE_ISSUER };
    const s = y.scope;
    if (!s) return { allow: true };
    if (!issuerSeesScope(core, y.by, s)) return { allow: false, reason: ERR_CTX_SCOPE };
    if (s.kind === "room" && s.topic && core.chats.topics.get(s.topic)?.room !== s.channel) return { allow: false, reason: ERR_CTX_SCOPE };
    return { allow: true };
  });

/** 桥接重置 (#811): core 由调用方给 (要渲染接入语, 在 grants-api)。 */
export const resetBridge = (core: Core, x: In<typeof BRIDGE_RESET>, inner: (y: In<typeof BRIDGE_RESET>) => Promise<Out<typeof BRIDGE_RESET>>) => aop.run(core, BRIDGE_RESET, x, inner);

export const grantMode = (core: Core, grant: CtxGrant) => aop.run(core, MODE, { grant }, async (y) => ({ mode: ctxAgentMode(y.grant) }));

/** 桥接转发 (#672): 先过急停门 (#2424, 拦下算已处理, 不再按 listen 送); core 见 CtxService.forward, 接了网关就以接入人身份发到 target 并记下, 否则不接。 */
export const forwardMention = async (core: Core, x: In<typeof FORWARD>): Promise<Out<typeof FORWARD>> => (await passGate(core, { uid: x.grant.uid, exit: "mention.forward", by: x.by, room: x.channel, ...(x.grant.scope.kind === "room" && x.grant.scope.topic ? { topic: x.grant.scope.topic } : {}), to: x.grant.name })) ? { handled: true } : aop.run(core, FORWARD, x, (y) => core.ctx.forward(y));

/** 补充判定 (#778): core 只认人说的, 被引用那条 @ 了它或是它发的。 */
export const supplementMention = (core: Core, x: In<typeof SUPPLEMENT>) => aop.run(core, SUPPLEMENT, x, async (y) => ({ supplement: y.hop === 0 && (y.ref.mentioned || y.ref.own) }));

/** 新 @ 并进还在跑的上一回合 (#827): core 只认人说的, 在跑且之间没重置。 */
export const mergeTurn = (core: Core, x: In<typeof MERGE>) => aop.run(core, MERGE, x, async (y) => ({ merge: y.hop === 0 && y.running && !y.reset }));

/** 定时巡群被 @ (#752): core 不接, 照旧等下一轮 next (这条带 mentioned); 云 Agent 插件把接了网关账号的投进它建定时任务的对话。 */
export const deliverTrigger = (core: Core, x: In<typeof TRIGGER_DELIVER>) => aop.run(core, TRIGGER_DELIVER, x, async () => ({ handled: false }));

/** 桥接回发 (#672): core 见 CtxService.reply, 以它的身份发回原群并引用那条 @。 */
export const replyMention = (core: Core, x: In<typeof REPLY>) => (handoffTick(core, x.grant.id, x.channel, x.seq), aop.run(core, REPLY, x, (y) => core.ctx.reply(y))); // 回合每步进展记进交接观测的静默 (#2420, 只在内存)

/** 桥接工作状态 (#681): core 是协议 ctxBridgeWork (没超时的转发是工作中, 刚落定的失败或超时带原因), 插件可换状态或说法。 */
export const workMention = (core: Core, x: In<typeof BUSY>) => aop.run(core, BUSY, x, async (y) => ctxBridgeWork(y.rows, y.now, y.facts) ?? {});

/** 桥接调度 (#723): core 见协议 bridgeAdmitCore (Agent 催在忙的拦下 #2350; 同群在跑放行, 话追加进正在跑的回合 #674; 坑满或前面有别的群排队就排队; 否则放行)。 */
export const bridgeAdmit = (core: Core, x: In<typeof ADMIT>) => aop.run(core, ADMIT, x, async (y) => bridgeAdmitCore(y));

/** 跨群读 (#723): core 见 access.ts readGuardCore (单群令牌原样; 群主关了读本群的拦; 有任务群时要等于任务群, 或任务群的人都看得到它)。 */
export const readGuard = (core: Core, x: In<typeof GUARD>) => aop.run(core, GUARD, x, async (y) => readGuardCore(core, y));

/** 执行记录 (#712): core 只判权限, 不许看 denied; 许看但没有管会话的插件接时说没有记录 (网关对话由云 Agent 插件取)。 */
export const turnRecord = (core: Core, x: In<typeof RECORD>) => aop.run(core, RECORD, x, async (y) => (y.allowed ? { items: [], note: TURN_RECORD_NONE } : { denied: true }));

/** 网关连通 (#861): core 不认识网关, 给空; 云 Agent 插件按最近一次请求或 /health 探测给。 */
export const gatewayOnline = (core: Core, x: In<typeof ONLINE>) => aop.run(core, ONLINE, x, async () => ({}));

/** 进度卡换内容: core: 协议 cardStep (第 8 节的表)。 */
export const cardUpdate = (core: Core, x: In<typeof CARD>) => aop.run(core, CARD, x, async (y) => cardStep(y.card, y.event));

/** 它在本群做什么 (#779): core: 没有卡。 */
export const workCard = (core: Core, x: In<typeof WORK_CARD>) => aop.run(core, WORK_CARD, x, async () => ({}));

/** PR 事件: core: 什么也不改。 */
export const prEvent = (core: Core, x: In<typeof PR>) => aop.run(core, PR, x, async () => ({ cards: 0 }));

/** issue 标题: core: 不知道。 */
export const issueRead = (core: Core, x: In<typeof ISSUE_READ>) => aop.run(core, ISSUE_READ, x, async () => ({}));

/** 代码托管数据的镜像新不新鲜: core: 不知道, 按不新鲜算 (定时同步照旧)。 */
export const mirrorFresh = (core: Core, x: In<typeof MIRROR_FRESH>) => aop.run(core, MIRROR_FRESH, x, async () => ({ fresh: false }));

/** 注入上下文的工作区: core: 没有。 */
export const workspaceContext = (core: Core, x: In<typeof WS_CTX>) => aop.run(core, WS_CTX, x, async () => ({ list: [] }));

/** 外接令牌的工作区列表 (#749): core: 没有; hxoa 插件按逻辑工作区与全局机器顺序填。 */
export const overviewForward = (core: Core, x: In<typeof OV_FWD>) => aop.run(core, OV_FWD, x, async () => undefined);
export const agentWorkspaces = (core: Core, x: In<typeof AGENT_WS>) => aop.run(core, AGENT_WS, x, async () => ({ workspaces: [], order: [], granted: false }));
/** 切点 agent.workspaces.prefetch (#1590): core 不读任何一台, 清单空时照原路 Hub 自取。 */
export const agentWorkspacesPrefetch = (core: Core, x: In<typeof AGENT_WS_PREFETCH>) => aop.run(core, AGENT_WS_PREFETCH, x, async () => ({ fetch: [] as GwFetch[] }));

/** 工作区列表渲染成一段 (提示词 agent-workspaces, 每行 agent-workspace-line), 不替 Agent 选; 没有工作区回空串。 */
export function workspacesText(book: PromptBook, list: readonly WsContext[]): string {
  if (!list.length) return "";
  const line = (w: WsContext) => say(book, "agent-workspace-line", { name: w.name, host: w.host ?? "", path: w.path ?? "", note: w.note ?? "", base: w.base ?? "", token: w.token ?? "", profile: w.profile ?? "" }).trimEnd();
  return say(book, "agent-workspaces", { lines: list.map(line).join("\n"), count: String(list.length) }).trimEnd();
}

/** 派活会话初始化提示里的工作区一段 (#700): 补发授权颁发后才加的绑定, 只有这次新建的带登录; 外接令牌明文不在手上, 旧的解不出也不带。 */
export const workspacesToAgent = async (core: Core, x: { grant: CtxGrant; channel?: string }): Promise<string> => workspacesText(agentBook(core.prompts, x.grant), (await workspaceContext(core, { ...x, mint: true })).list);

/** 某个 Agent 或群看到的工作区一段, 不带令牌。 */
export const workspacesFor = async (core: Core, x: { grant?: CtxGrant; channel?: string }): Promise<string> => workspacesText(x.grant ? agentBook(core.prompts, x.grant) : core.prompts, (await workspaceContext(core, x)).list.map(({ token: _t, ...w }) => w));

/** 网关被拒后要不要换 IP 重试 (#861): core 由云 Agent 插件给 (换这个账号的代理, 最多 CLOUD_AGENT_ROTATE_MAX 次), 插件可收紧, 改次数或换做法。 */
export const forbiddenRetry = (core: Core, x: In<typeof RETRY>, inner: (y: In<typeof RETRY>) => Promise<Out<typeof RETRY>>) => aop.run(core, RETRY, x, inner);
/** 网关 run.failed 怎么算 (#1055): core 见协议 cloudRunFailOf。 */
export const runFail = (core: Core, x: In<typeof RUN_FAIL>) => aop.run(core, RUN_FAIL, x, async (y) => cloudRunFailOf(y));
export const bridgeWatch = (core: Core, x: In<typeof BRIDGE_WATCH>) => aop.run(core, BRIDGE_WATCH, x, async () => ({}));
/** 回合派生态的读写 (#1439): core 由云 Agent 插件给 (Hub 发送表)。 */
export const runsStore = (core: Core, x: In<typeof RUNS_STORE>, inner: (y: In<typeof RUNS_STORE>) => Promise<Out<typeof RUNS_STORE>>) => aop.run(core, RUNS_STORE, x, inner);
/** 网关会话里这一回合 -> 卡上的过程 (#2444): core 由云 Agent 插件给 (turn-run-map.ts turnRunNow)。 */
export const turnSteps = (core: Core, x: In<typeof TURN_STEPS>, inner: (y: In<typeof TURN_STEPS>) => Promise<Out<typeof TURN_STEPS>>) => aop.run(core, TURN_STEPS, x, inner);
