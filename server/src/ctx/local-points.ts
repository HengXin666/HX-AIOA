import type { AgentCtl, AgentCtlFrame, AgentLocalState, CtxGrant, CtxLocalAgent, CtxStatusReq, LocalSwapShadow } from "@hx-aioa/protocol";

// 本地 Agent 适配器的切点类型 (#2419, 并进 GrantPoints, 契约在协议 AOP_POINTS_LOCAL)
export type LocalPoints = {
  "agent.local.status": { in: { grant: CtxGrant; req: CtxStatusReq; prev: AgentLocalState }; out: { state: AgentLocalState } };
  "agent.local.pool": { in: { uid: string; grants: CtxGrant[] }; out: { rows: CtxLocalAgent[] } };
  "agent.local.ctl": { in: { by?: CtxGrant; to?: CtxGrant; ctl: AgentCtl }; out: { frame?: AgentCtlFrame; deny?: string; via?: string } };
  "agent.local.swap": { in: { grant: CtxGrant; state: AgentLocalState; oldestUnacked?: number; online?: boolean; lost?: boolean; beat?: number }; out: { shadow?: LocalSwapShadow } };
};
