import { crLineComment, crSummaryText, crVerdictOf, gateSubmission, type CrContext, type CrFinding, type CrGateIn, type CrGateReject, type CrLedgerOp, type CrRepo, type CrRound, type CrRoundNo, type CrRun, type CrSummaryIn, type CrVerdict, type CtxGrant } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import type { Core } from "../core";
import type { GrantPoints } from "../ctx/grant-points";

export type VcsPrEvent = GrantPoints["vcs.pr.event"]["in"];
export type CrScheduleIn = { event: VcsPrEvent; config: CrRepo; run: CrRun | null; now: number };
export type CrScheduleOut = { due?: number; skip?: string; reopen?: boolean; close?: boolean };
export type CrPickIn = { uid: string; repo: string; number: number; n: CrRoundNo; mode: CrContext; pool: string; exclude: string[] };
export type CrPickOut = { grant?: CtxGrant; token?: string; name?: string; mode: CrContext; why?: string };
export type CrRoute = "done" | "rollback" | "final";
export type CrPoolOption = { value: string; label: string };
export type CrPoolOut = { options: CrPoolOption[]; errors?: string[] };
export type CrRender = { kind: "line"; finding: CrFinding; seq: number } | { kind: "summary"; summary: CrSummaryIn };

// 代码评审插件自己的切点 (契约登记在协议 aop-points-codereview.ts, #2273)
export type CodeReviewPoints = {
  "codereview.finding.gate": { in: { round: CrRound; gate: CrGateIn }; out: { rejected: CrGateReject[]; ops: CrLedgerOp[] } };
  "codereview.run.schedule": { in: CrScheduleIn; out: CrScheduleOut };
  "codereview.reviewer.pick": { in: CrPickIn; out: CrPickOut };
  "codereview.verdict": { in: { run: CrRun; round: CrRound; ledger: CrFinding[]; final: boolean; author?: string }; out: { verdict: Exclude<CrVerdict, "">; route: CrRoute } };
  "codereview.comment.render": { in: CrRender; out: { markdown: string } };
  "codereview.pool.options": { in: { uid: string }; out: CrPoolOut };
};
type In<P extends keyof CodeReviewPoints> = CodeReviewPoints[P]["in"];

/** 切点 codereview.finding.gate: core 是协议 gateSubmission (锚点, 证据, 预算, 结论齐全, 同块不重报)。 */
export const gate = (core: Core, x: In<"codereview.finding.gate">) => aop.run(core, "codereview.finding.gate", x, async (y) => gateSubmission(y.gate));

/** 切点 codereview.run.schedule: core 见 schedule.ts scheduleCore。 */
export const schedule = (core: Core, x: CrScheduleIn, dflt: (x: CrScheduleIn) => CrScheduleOut) => aop.run(core, "codereview.run.schedule", x, async (y) => dflt(y));

/** 切点 codereview.reviewer.pick: core 见 pick.ts pickCore。 */
export const pick = (core: Core, x: CrPickIn, dflt: (x: CrPickIn) => Promise<CrPickOut>) => aop.run(core, "codereview.reviewer.pick", x, dflt);

/** 切点 codereview.verdict: core 按台账 (协议 crVerdictOf), 到顶给 final, 需改且有作者会话时发回 (rollback)。 */
export const verdict = (core: Core, x: In<"codereview.verdict">) =>
  aop.run(core, "codereview.verdict", x, async (y) => {
    const v = crVerdictOf(y.ledger);
    return { verdict: v, route: y.final ? "final" : v === "changes" && y.author ? "rollback" : "done" };
  });

/** 切点 codereview.pool.options: core 见 pool.ts poolOptionsCore (账号网关的全部分组)。 */
export const poolOptions = (core: Core, uid: string, dflt: (uid: string) => Promise<CrPoolOut>) => aop.run(core, "codereview.pool.options", { uid }, (y) => dflt(y.uid));

/** 切点 codereview.comment.render: core 是协议 crLineComment / crSummaryText; 插件可换版式。 */
export const render = (core: Core, x: CrRender) => aop.run(core, "codereview.comment.render", x, async (y) => ({ markdown: y.kind === "line" ? crLineComment(y.finding, y.seq) : crSummaryText(y.summary) }));
