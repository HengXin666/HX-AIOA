// 切点契约登记表的一段 (#2423, LoLi-PR L2): 议题卡结构化字段的状态闸, 验收, 进展, 租约, 等主人判定; core: 在协议 topic-fields.ts; 由 aop.ts 合并成 AOP_POINTS
import { ctx, scalar, REACH_ROOM, type AopPointDef } from "./aop-def";

const ISSUE = "#2423";

export const AOP_POINTS_TOPIC = {
  // 改卡时 state 走一步: core: 进 closed 要全部验收通过且写的人是验收路径 (评审, CI, 服务端, 主人); 插件可放宽或加限制
  "topic.state.transition": {
    run: "server",
    sync: true,
    subject: "sender",
    subjectAt: "by", reach: REACH_ROOM,
    input: { topic: ctx("Topic"), from: ctx("TopicState?"), to: ctx("TopicState"), by: ctx("string"), writer: ctx("TopicWriter"), acceptance: ctx("TopicAcceptance[]") },
    output: { allow: scalar("boolean"), why: scalar("string?") },
    core: "core:topic-state-gate (协议 stateTransitionCore)",
    issue: ISSUE,
  },
  // 一条验收的 passes 变了: core: 只认验收路径, 干活的 Agent 只能提 evidence
  "topic.acceptance.judge": {
    run: "server",
    sync: true,
    subject: "sender",
    subjectAt: "by", reach: REACH_ROOM,
    input: { topic: ctx("Topic"), item: ctx("TopicAcceptance"), before: ctx("TopicAcceptance?"), by: ctx("string"), writer: ctx("TopicWriter") },
    output: { allow: scalar("boolean"), why: scalar("string?") },
    core: "core:topic-verify-only (协议 acceptanceJudgeCore)",
    issue: ISSUE,
  },
  // 这次改卡算不算真进展 (真才更新 lastProgressAt): core: delivery, 验收结果, state 变了才算
  "topic.progress.mark": {
    run: "server",
    sync: true,
    subject: "sender",
    subjectAt: "by", reach: REACH_ROOM,
    input: { before: ctx("Topic"), after: ctx("Topic"), by: ctx("string") },
    output: { progress: scalar("boolean") },
    core: "core:topic-progress (协议 progressMarkCore)",
    issue: ISSUE,
  },
  // 负责人租约到点: core: 影子模式, 只给 "本该交回 parent" 的事件, 不改负责人 (时长取 L0 #2420 报告)
  "topic.owner.lease": {
    run: "server",
    sync: true,
    subject: "resource-owner",
    reach: REACH_ROOM,
    input: { topic: ctx("Topic"), now: ctx("number") },
    output: { expired: scalar("boolean"), over: scalar("number"), to: scalar("string?"), apply: scalar("boolean") },
    core: "core:topic-lease-shadow (协议 leaseCheck, apply 恒为 false)",
    issue: ISSUE,
  },
  // 议题在不在等主人 (对账, 自动换人, 全局进展共用): core: 读 state, 不解析 "现在" 一栏
  "topic.wait.of": {
    run: "server",
    sync: true,
    subject: "resource-owner",
    reach: REACH_ROOM,
    input: { topic: ctx("Topic") },
    output: { wait: scalar("CtxIdleWait | null") },
    core: "core:topic-wait-state (协议 topicWaitCore)",
    issue: ISSUE,
  },
} as const satisfies Record<string, AopPointDef>;
