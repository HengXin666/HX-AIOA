// 切点契约登记表的一段 (#2273): 代码评审插件自己的切点 (命名空间 codereview.*, 设计 docs/design/code-review.md 第 10 节); 由 aop.ts 合并成 AOP_POINTS
import { ctx, list, scalar, REACH_DEPLOY, type AopPointDef } from "./aop-def";

export const AOP_POINTS_CODEREVIEW = {
  // 排程: hengxin666.github 发的 vcs.pr.event 进来, 对每个启用了这个仓库的账号定这个 PR 的下一步; due 是防抖到点时刻, close / reopen 是 PR 关掉与重开
  // core: 草稿, 已停, 到顶, head 没变的跳过 (skip 写原因); 重开把 closed 拉回 idle; 其余排 due = 现在 + 2 分钟, 连推只审最后一个
  "codereview.run.schedule": {
    run: "server",
    sync: false,
    subject: "resource-owner",
    subjectAt: "config.uid", reach: REACH_DEPLOY,
    input: { event: ctx("VcsPrEvent"), config: ctx("CrRepo"), run: scalar("CrRun | null"), now: ctx("number") },
    output: { due: scalar("number?"), skip: scalar("string?"), reopen: scalar("boolean?"), close: scalar("boolean?") },
    core: "core:debounce (server/src/codereview/schedule.ts scheduleCore)",
    issue: "#2273",
  },
  // 选人: 到点开轮时铸本轮令牌 (只读, 插件群范围, 只放行 submit), 在 pool 里按 ctx.dispatch.agents + ctx.dispatch.pick 选一个可派的, 排除 exclude 里的账号, 令牌绑上它
  // core: 不发会话 (由开轮先记下令牌再经 agent.session.send 发, 免得 Agent 在轮记下令牌前取任务卡); 要工作区却没接上时 mode 降为 diff 并写 why; 没人可派时不给 grant, 已铸的令牌收回
  "codereview.reviewer.pick": {
    run: "server",
    sync: false,
    subject: "resource-owner",
    subjectAt: "uid", reach: REACH_DEPLOY,
    input: { uid: ctx("string"), repo: ctx("string"), number: ctx("number"), n: ctx("CrRoundNo"), mode: scalar("CrContext"), pool: scalar("string"), exclude: list("string[]") },
    output: { grant: scalar("CtxGrant?"), token: scalar("string?"), name: scalar("string?"), mode: scalar("CrContext"), why: scalar("string?") },
    core: "core:mint-pick (server/src/codereview/pick.ts pickCore)",
    issue: "#2273",
  },
  // 闸门: Agent 交的一份结果过了形状校验后, 整份通过才进台账 (ops) 并把本轮记为已交; 有拒收就整份退回, 每条带一句理由, 占重交次数
  // gate 带本轮行号表 (index), 台账, 预算, 不审的路径, 待核对的跟踪号与新发现能落的锚点 (scope); core: 协议 gateSubmission (设计第 8.1 节 7 条); 插件可加复核, 收紧或改理由
  "codereview.finding.gate": {
    run: "server",
    sync: false,
    subject: "resource-owner",
    subjectAt: "round.uid", reach: REACH_DEPLOY,
    input: { round: ctx("CrRound"), gate: scalar("CrGateIn") },
    output: { rejected: list("CrGateReject[]"), ops: list("CrLedgerOp[]") },
    core: "core:gate (protocol codereview-gate.ts gateSubmission)",
    issue: "#2273",
  },
  // 结论与去向: 一轮发布时按台账定通过 / 需改, route 是 done (照常) / rollback (需改且 PR 正文有作者会话, 要点发回它) / final (到轮次上限, 不再开轮)
  // core: 协议 crVerdictOf (有待核对的必须改为需改); 插件可改结论或去向 (如需改时告警群)
  "codereview.verdict": {
    run: "server",
    sync: false,
    subject: "resource-owner",
    subjectAt: "run.uid", reach: REACH_DEPLOY,
    input: { run: ctx("CrRun"), round: ctx("CrRound"), ledger: list("CrFinding[]"), final: ctx("boolean"), author: ctx("string?") },
    output: { verdict: scalar("pass | changes"), route: scalar("done | rollback | final") },
    core: "core:ledger-verdict (server/src/codereview/points.ts verdict)",
    issue: "#2273",
  },
  // 发到 PR 上的文字: kind line 是一条新行评, summary 是每轮原地更新的总评; markdown 是正文 (跟踪号与隐藏标记由 core 带上, 换版式时要留着)
  // core: 协议 crLineComment / crSummaryText; 插件可换版式
  "codereview.comment.render": {
    run: "server",
    sync: false,
    subject: "deploy",
    reach: REACH_DEPLOY,
    input: { kind: ctx("line | summary"), finding: scalar("CrFinding?"), seq: ctx("number?"), summary: scalar("CrSummaryIn?") },
    output: { markdown: scalar("string") },
    core: "core:markdown (protocol codereview-text.ts)",
    issue: "#2273",
  },
  // 选人范围的候选: 插件页仓库配置的 "派给哪个云 Agent 分组" 下拉, 值存进 cr_repo.pool, 开轮时作 ctx.dispatch.agents 的 group (分组 id 只命中它所在的网关, 连同子分组)
  // core: 账号每个网关的全部分组, 名字带网关与上级路径; 读不到的网关记进 errors; 插件可增删或改名 (如只留评审用的分组)
  "codereview.pool.options": {
    run: "server",
    sync: false,
    subject: "resource-owner",
    subjectAt: "uid", reach: REACH_DEPLOY,
    input: { uid: ctx("string") },
    output: { options: list("{ value: string; label: string }[]"), errors: list("string[]?") },
    core: "core:gateway-groups (server/src/codereview/pool.ts poolOptionsCore)",
    issue: "#2273",
  },
} as const satisfies Record<string, AopPointDef>;
