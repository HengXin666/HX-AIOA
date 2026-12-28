// 切点契约登记表的一段 (#2273): 代码评审插件自己的切点 (命名空间 codereview.*, 设计 docs/design/code-review.md 第 10 节); 由 aop.ts 合并成 AOP_POINTS
import { ctx, list, scalar, REACH_DEPLOY, type AopPointDef } from "./aop-def";

export const AOP_POINTS_CODEREVIEW = {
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
