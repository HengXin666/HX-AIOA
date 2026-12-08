import { AGENT_KINDS, type AgentKind, type CloudMode, type CtxGrantCreate, type TokenAgentKind } from "@hx-aioa/protocol";

// 群里接入 Agent (#534): 先选本地 / 云, 云 Agent 再分用户触发 / 定时巡群; 请求都从协议的种类表来, 不问名字, 不选产品
export type Family = "local" | "cloud";
export const FAMILIES: readonly Family[] = ["cloud", "local"];

export const kindOf = (family: Family, mode: CloudMode): AgentKind => (family === "local" ? "local" : mode === "user" ? "cloud-user" : "cloud-poll");

/** 外接令牌的请求: 范围就是这个群, 权限取这种 Agent 的上限; 名字由服务端按种类给。 */
export function tokenRequest(kind: TokenAgentKind, channel: string): CtxGrantCreate {
  return { kind, scope: { kind: "room", channel }, perms: [...AGENT_KINDS[kind].perms] };
}

/** 定时巡群的请求体: 可读本群, 完整接入, 名字与任务都不问 (之后在群里跟它说)。 */
export const pollBody = (channel: string) => ({ reads: [channel], mode: "full" as const });

// 生成过的一句话: ref 是外接令牌 id 或群密钥 keyId, 与服务端 agent_joined 帧对上; 没复制过的关窗时收回
export type Cred = { kind: AgentKind; ref: string; line: string; copied: boolean };
export const unused = (creds: readonly (Cred | undefined)[]): Cred[] => creds.filter((c): c is Cred => !!c && !c.copied);
export const credOf = (creds: readonly (Cred | undefined)[], ref: string): Cred | undefined => creds.find((c) => c?.ref === ref);
