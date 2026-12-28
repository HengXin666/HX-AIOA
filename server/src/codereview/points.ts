import type { CrFinding, CrGateReject, CrLedgerOp, CrRound, CrSubmission } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import type { Core } from "../core";

// 代码评审插件自己的切点 (契约登记在协议 aop-points-codereview.ts, #2273)
export type CodeReviewPoints = {
  "codereview.finding.gate": { in: { round: CrRound; submission: CrSubmission; ledger: CrFinding[] }; out: { rejected: CrGateReject[]; ops: CrLedgerOp[] } };
};
type GateIn = CodeReviewPoints["codereview.finding.gate"]["in"];

/** 切点 codereview.finding.gate: core:gate-pass 整份放行, 不写台账; 锚点, 证据, 预算与结论齐全的核对是后续切片换掉的这一层。 */
export const gate = (core: Core, x: GateIn) => aop.run(core, "codereview.finding.gate", x, async () => ({ rejected: [], ops: [] }));
