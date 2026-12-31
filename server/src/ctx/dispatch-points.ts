import type { CtxDispatchAgent, DispatchFailCause, QuotaCandidate, CtxAgentPatchReq, CtxAgentPlaced, CtxAgents, CtxDispatchBridgeReq, CtxDispatchBridged, CtxDispatchReply, CtxDispatchReq, CtxDispatched, CtxGatewayAgent, CtxGrant, CtxLocalAgent, DispatchStats } from "@hx-aioa/protocol";

// 调度网关 Agent 的切点类型 (并进 GrantPoints, 契约在协议 AOP_POINTS)
export type DispatchPoints = {
  // 外接令牌调度颁发人网关里的云 Agent (#861): 列出, 发活, 按 messageId 取回复; core 要 dispatch 权限, 只碰颁发人自己的网关
  // group: 只列这个分组 (名或 id); full: 只列额度满的 (#877)
  "ctx.dispatch.agents": { in: { grant: CtxGrant; quota: boolean; group?: string; full?: boolean; platform?: string; pick?: boolean }; out: CtxAgents };
  // 派活选人 (#1158): agents 是带额度的列表; core 按协议 dispatchPickCore 分档 (已接入空闲有额度的在前, 名字不参与) 并给统计
  // locals (#2492): 颁发人名下的本地行, core 按 localPickCore 过滤排进 local (影子期只列, 不进 pick)
  "ctx.dispatch.pick": { in: { grant: CtxGrant; agents: CtxGatewayAgent[]; locals?: CtxLocalAgent[] }; out: { pick: CtxGatewayAgent[]; stats: DispatchStats; local?: CtxLocalAgent[] } };
  "ctx.dispatch.send": { in: { grant: CtxGrant; req: CtxDispatchReq }; out: CtxDispatched };
  "ctx.dispatch.reply": { in: { grant: CtxGrant; messageId: string }; out: CtxDispatchReply };
  "ctx.dispatch.bridge": { in: { grant: CtxGrant; req: CtxDispatchBridgeReq }; out: CtxDispatchBridged };
  "ctx.dispatch.place": { in: { grant: CtxGrant; gateway: string; agentId: string; name: string }; out: CtxAgentPlaced };
  // 桥接令牌释放后把 Agent 移回 未使用/<平台>/空闲 (#906); null 是不用移 (不是桥接, 还有别的有效桥接, 已被人手移出 AIOA使用中)
  "ctx.dispatch.unplace": { in: { grant: CtxGrant }; out: CtxAgentPlaced | null };
  // 额度用完移出待命池 (#1158 P3): agentIds 是标了 quotaOut 的; core 把不忙, 没有有效桥接指着的移到 未使用/<平台>/额度用完, 插件可改成只标不移
  "ctx.dispatch.recycle": { in: { grant: CtxGrant; gateway: string; agentIds: string[] }; out: { moved: string[] } };
  // 改网关 Agent 的名字与分组 (#877): core 经网关工作区元数据接口改, 只碰颁发人自己的网关
  "ctx.dispatch.patch": { in: { grant: CtxGrant; gateway: string; agentId: string; patch: CtxAgentPatchReq }; out: CtxGatewayAgent };
  // 派活失败换人 (#998, #1853 服务端自动换人也过它, 契约在协议 AOP_POINTS): core 是协议 dispatchFailCore
  "agent.dispatch.fail": { in: { agent: CtxDispatchAgent; cause: DispatchFailCause; attempt: number; candidates: QuotaCandidate[] }; out: { retry?: boolean; to?: string; skip?: boolean } };
};
