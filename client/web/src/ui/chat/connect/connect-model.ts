import { AGENT_KINDS, CTX_PRODUCT_DEFAULT, type AgentKind, type AgentMode, type CtxGrantCreate, type CtxProduct, type TokenAgentKind } from "@hx-aioa/protocol";

// 群里接入 Agent (#534): 先选本地 / 云, 云 Agent 再分两个 tab; 三种的请求都从协议的种类表来, 界面不另写权限
export type Family = "local" | "cloud";
export type CloudTab = "user" | "poll";
export type PollDraft = { name: string; task: string; mode: AgentMode };
export const EMPTY_POLL: PollDraft = { name: "", task: "", mode: "full" };

export const kindOf = (family: Family, tab: CloudTab): AgentKind => (family === "local" ? "local" : tab === "user" ? "cloud-user" : "cloud-poll");

/** 外接令牌的请求: 范围就是这个群, 权限取这种 Agent 的上限; 本地 Agent 才带产品。 */
export function tokenRequest(kind: TokenAgentKind, channel: string, name: string, product: CtxProduct = CTX_PRODUCT_DEFAULT): CtxGrantCreate {
  return { kind, name: name.trim(), scope: { kind: "room", channel }, perms: [...AGENT_KINDS[kind].perms], ...(kind === "local" ? { product } : {}) };
}

/** 定时巡群的请求体: 沿用原接入 (可读本群, 接法, 每轮任务)。 */
export function pollBody(channel: string, d: PollDraft): Record<string, unknown> {
  const task = d.task.trim();
  return { name: d.name.trim(), reads: [channel], mode: d.mode, ...(task ? { task } : {}) };
}
