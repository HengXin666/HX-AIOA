import type { CrContext, CrFinding, CrGateReject, CrLedgerOp, CrRepo, CrRound, CrRoundNo, CrRun, CrSubmission, CtxGrant } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import type { Core } from "../core";
import type { GrantPoints } from "../ctx/grant-points";

export type VcsPrEvent = GrantPoints["vcs.pr.event"]["in"];
export type CrScheduleIn = { event: VcsPrEvent; config: CrRepo; run: CrRun | null; now: number };
export type CrScheduleOut = { due?: number; skip?: string; reopen?: boolean; close?: boolean };
export type CrPickIn = { uid: string; repo: string; number: number; n: CrRoundNo; mode: CrContext; pool: string; exclude: string[] };
export type CrPickOut = { grant?: CtxGrant; token?: string; name?: string; mode: CrContext; why?: string };

// 代码评审插件自己的切点 (契约登记在协议 aop-points-codereview.ts, #2273)
export type CodeReviewPoints = {
  "codereview.finding.gate": { in: { round: CrRound; submission: CrSubmission; ledger: CrFinding[] }; out: { rejected: CrGateReject[]; ops: CrLedgerOp[] } };
  "codereview.run.schedule": { in: CrScheduleIn; out: CrScheduleOut };
  "codereview.reviewer.pick": { in: CrPickIn; out: CrPickOut };
};
type GateIn = CodeReviewPoints["codereview.finding.gate"]["in"];

/** 切点 codereview.finding.gate: core:gate-pass 整份放行, 不写台账; 锚点, 证据, 预算与结论齐全的核对是后续切片换掉的这一层。 */
export const gate = (core: Core, x: GateIn) => aop.run(core, "codereview.finding.gate", x, async () => ({ rejected: [], ops: [] }));

/** 切点 codereview.run.schedule: core 见 schedule.ts scheduleCore。 */
export const schedule = (core: Core, x: CrScheduleIn, dflt: (x: CrScheduleIn) => CrScheduleOut) => aop.run(core, "codereview.run.schedule", x, async (y) => dflt(y));

/** 切点 codereview.reviewer.pick: core 见 pick.ts pickCore。 */
export const pick = (core: Core, x: CrPickIn, dflt: (x: CrPickIn) => Promise<CrPickOut>) => aop.run(core, "codereview.reviewer.pick", x, dflt);
