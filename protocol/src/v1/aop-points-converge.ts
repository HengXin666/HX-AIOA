// 切点契约登记表的一段 (#2426 L7): 概念收敛成 项目 / 议题 / 回合 三层; core: 在协议 topic-tree.ts need-me.ts converge.ts, 服务端调用在 server/src/converge/; 由 aop.ts 合并成 AOP_POINTS
import { ctx, list, scalar, REACH_DEPLOY, REACH_ROOM, type AopPointDef } from "./aop-def";

const ISSUE = "#2426";

export const AOP_POINTS_CONVERGE = {
  // 写议题子项: 开发类待办与看板行并成议题 children[]; core: 按 id 合并, after 只许指向本议题的子项且不成环, 违者回 deny; 插件可改入参 (如自动补 who) 或加限制
  "topic.child.write": {
    run: "server",
    sync: true,
    subject: "sender",
    subjectAt: "by", reach: REACH_ROOM,
    input: { topic: ctx("number"), by: ctx("string"), children: ctx("TopicChild[]"), inputs: list("TopicChild[]") },
    output: { children: list("TopicChild[]"), deny: scalar("string?") },
    core: "core:topic-child (协议 topicChildWriteCore)",
    issue: ISSUE,
  },
  // 改议题关卡: 评审件并成 gate; core: 只有主人本人能点头或要改, 只有待评审能走到点头 / 要改, 要改后可重新提交; 插件可加限制 (如要 CI 绿) 或改结果
  "topic.gate.set": {
    run: "server",
    sync: true,
    subject: "resource-owner",
    subjectAt: "by", reach: REACH_DEPLOY,
    input: { topic: ctx("number"), by: ctx("string"), main: ctx("boolean"), now: ctx("number"), gate: ctx("TopicGate?"), next: scalar("TopicGateState") },
    output: { gate: scalar("TopicGate?"), deny: scalar("string?") },
    core: "core:topic-gate (协议 topicGateSetCore)",
    issue: ISSUE,
  },
  // 收 "需要我" 条目: 关卡, 等回答的任务, 需要我事件, 提问, @我; core: 合并同 id 留最新, 去掉分诊藏起来的, 按类排序; 插件可加减条目
  "need_me.collect": {
    run: "server",
    sync: true,
    subject: "viewer",
    subjectAt: "uid", reach: REACH_DEPLOY,
    input: { uid: ctx("string"), now: ctx("number"), triage: ctx("NeedMeTriage"), items: list("NeedMeItem[]") },
    output: { items: list("NeedMeItem[]") },
    core: "core:need-me (协议 needMeCollectCore)",
    issue: ISSUE,
  },
  // 回合挂议题: 回合卡, 进度卡, 任务卡, 工作流运行都要有议题; core: 带了用带的, 没带挂本群 "未归类" 议题, 没有就回 open 让服务端新开; 插件可按自己的规则改挂
  "turn.attach": {
    run: "server",
    sync: true,
    subject: "sender",
    subjectAt: "by", reach: REACH_ROOM,
    input: { room: ctx("string"), by: ctx("string"), topic: scalar("number?"), unsorted: ctx("number?") },
    output: { topic: scalar("number?"), open: scalar("string?") },
    core: "core:turn-attach (协议 turnAttachCore)",
    issue: ISSUE,
  },
  // 未归类视图: 本群没挂议题的派活列给两端议题页; core: 接了网关账号, 整群范围, 没过期的令牌, 新的在前; 只读, 不开议题; 插件可加减条目或改状态句
  "topic.unsorted.list": {
    run: "server",
    sync: true,
    subject: "viewer",
    subjectAt: "viewer", reach: REACH_ROOM,
    input: { room: ctx("string"), viewer: ctx("string"), now: ctx("number"), grants: ctx("CtxGrant[]") },
    output: { items: list("TopicUnsortedItem[]") },
    core: "core:topic-unsorted (协议 unsortedListCore)",
    issue: ISSUE,
  },
  // 未归类挂到议题 (#2594): 主人把未归类的一把整群派活令牌收进本群进行中的议题; core: 令牌仍在未归类, 议题在本群且进行中, 只放行派活人或群主; 插件可加限制 (如只许挂到带某标签的议题)
  "topic.unsorted.attach": {
    run: "server",
    sync: true,
    subject: "sender",
    subjectAt: "by", reach: REACH_ROOM,
    input: { grant: ctx("CtxGrant"), by: ctx("string"), topic: ctx("Topic?"), issuer: ctx("boolean"), owner: ctx("boolean"), now: ctx("number") },
    output: { deny: scalar("string?") },
    core: "core:topic-unsorted-attach (协议 unsortedAttachCore)",
    issue: "#2594",
  },
  // 域迁移: 按主人选的方式 (迁成项目 / 迁成标签) 给每个域出一步; core: 只出计划不写库; 插件可改计划 (如某些域留着)
  "migrate.domain": {
    run: "server",
    sync: true,
    subject: "deploy",
    subjectAt: "uid", reach: REACH_DEPLOY,
    input: { uid: ctx("string"), mode: scalar("MigrateDomainMode"), domains: ctx("Domain[]"), places: ctx("ChatPlace[]") },
    output: { moves: list("DomainMove[]") },
    core: "core:migrate-domain (协议 migrateDomainCore)",
    issue: ISSUE,
  },
  // 域迁移写库前最后一关 (#2541): 主人点了执行, 步骤交给写库前过这里; core: 原样放行; 插件可删步 (某些域先留着) 或回 deny 拦下
  "migrate.domain.apply": {
    run: "server",
    sync: true,
    subject: "deploy",
    subjectAt: "uid", reach: REACH_DEPLOY,
    input: { uid: ctx("string"), steps: list("MigrateStep[]") },
    output: { steps: list("MigrateStep[]"), deny: scalar("string?") },
    core: "core:migrate-apply (协议 migrateApplyCore)",
    issue: "#2541",
  },
} as const satisfies Record<string, AopPointDef>;
