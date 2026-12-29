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
  // core: 现在只放行并不写台账 (锚点, 证据, 预算与结论齐全的核对在后续切片); 插件可加复核, 收紧或改理由
  "codereview.finding.gate": {
    run: "server",
    sync: false,
    subject: "resource-owner",
    subjectAt: "round.uid", reach: REACH_DEPLOY,
    input: { round: ctx("CrRound"), submission: scalar("CrSubmission"), ledger: list("CrFinding[]") },
    output: { rejected: list("CrGateReject[]"), ops: list("CrLedgerOp[]") },
    core: "core:gate-pass (server/src/codereview/points.ts gateCore)",
    issue: "#2273",
  },
} as const satisfies Record<string, AopPointDef>;
