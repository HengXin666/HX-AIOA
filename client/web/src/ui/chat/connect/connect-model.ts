import { AGENT_KINDS, type AgentKind, type CloudMode, type CtxGrantCreate, type CtxProduct, type TokenAgentKind } from "@hx-aioa/protocol";

// 群里接入 Agent (#534): 先选本地 / 云, 云 Agent 再分用户触发 / 定时巡群; 请求都从协议的种类表来, 不问名字; 任务与本地 Agent 的产品由主人定 (#571)
export type Family = "local" | "cloud";
export const FAMILIES: readonly Family[] = ["cloud", "local"];

export const kindOf = (family: Family, mode: CloudMode): AgentKind => (family === "local" ? "local" : mode === "user" ? "cloud-user" : "cloud-poll");

// 主人在接入窗口里定的: 让它做什么 (#571, 必填), 本地 Agent 还要选是哪个产品, 不让 Agent 自己去网页挑
export type Brief = { task: string; product: CtxProduct };
export const TASK_HINT: Record<AgentKind, string> = {
  local: "比如: 被 @ 时按群里说的改这个仓库的代码, 改完开 PR",
  "cloud-user": "比如: 把本群今天的讨论整理成纪要发回来",
  "cloud-poll": "比如: 看 linux.do 最新帖子, 挑出福利, 开源项目和 AI 资讯发到本群, 跳过广告; 没有新的就不出声",
};

/** 外接令牌的请求: 范围就是这个群, 权限取这种 Agent 的上限; 名字由服务端按种类给。 */
export function tokenRequest(kind: TokenAgentKind, channel: string, b: Brief): CtxGrantCreate {
  return { kind, scope: { kind: "room", channel }, perms: [...AGENT_KINDS[kind].perms], task: b.task.trim(), ...(kind === "local" ? { product: b.product } : {}) };
}

/** 定时巡群的请求体: 可读本群, 完整接入, 每轮任务是主人写的那句。 */
export const pollBody = (channel: string, task: string) => ({ reads: [channel], mode: "full" as const, task: task.trim() });

// 生成过的一句话: ref 是外接令牌 id 或群密钥 keyId, 与服务端 agent_joined 帧对上; 没复制过的关窗时收回
export type Cred = { kind: AgentKind; ref: string; line: string; copied: boolean };
export const unused = (creds: readonly (Cred | undefined)[]): Cred[] => creds.filter((c): c is Cred => !!c && !c.copied);
export const credOf = (creds: readonly (Cred | undefined)[], ref: string): Cred | undefined => creds.find((c) => c?.ref === ref);
