import type { CtxAdvanced, CtxAdvanceMode, CtxAdvancePlan, CtxAdvanceReady, CtxBudgetVerdict, CtxGateIn, CtxGateOut, CtxGatewayAgent, CtxGrant, CtxLocalAgent, CtxStallVerdict, StallPrint, TaskBudget, TaskSpent } from "@hx-aioa/protocol";

// 推进器与护栏的切点类型 (#2424, 并进 GrantPoints, 契约在协议 AOP_POINTS_ADVANCE)
export type AdvancePoints = {
  "ctx.advance.plan": { in: { uid: string; now: number }; out: CtxAdvancePlan };
  "ctx.advance.pick": { in: { uid: string; ready: CtxAdvanceReady; agents: CtxGatewayAgent[]; taken: string[]; locals?: CtxLocalAgent[] }; out: { order: CtxGatewayAgent[]; local?: CtxLocalAgent[] } };
  "ctx.advance.send": { in: { uid: string; ready: CtxAdvanceReady; order: CtxGatewayAgent[]; mode: CtxAdvanceMode; lead: CtxGrant }; out: CtxAdvanced };
  "ctx.stall.judge": { in: { uid: string; who: string; prints: StallPrint[]; after?: number }; out: CtxStallVerdict };
  "ctx.budget.check": { in: { uid: string; topic: number; budget: TaskBudget; spent: TaskSpent; now: number }; out: CtxBudgetVerdict };
  "ctx.dispatch.gate": { in: CtxGateIn; out: CtxGateOut };
};
