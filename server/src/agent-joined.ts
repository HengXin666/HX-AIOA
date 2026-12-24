import { agentJoinedText, type AgentJoinedFrame, type RouteInfo, type SourceRef } from "@hx-aioa/protocol";
import { messageInput } from "./api-events";
import type { Core } from "./core";
import { hintRoute } from "./rules/engine";

// 接入完成 (#534): 凭据第一次被用上时在群里说一句, 不响铃; 再给颁发人推一帧, 接入弹窗据此结束等待
const ROUTE: RouteInfo = hintRoute("quiet", "Agent 接入");

/** Agent 以自己的身份在群里说一句接入相关的话 (已接入, 自助接入 #877), 不响铃; topic 是议题范围的令牌说在它的议题里。 */
export async function agentSays(core: Core, channel: string, text: string, source: SourceRef, topic?: number): Promise<void> {
  const input = messageInput({ text });
  if (typeof input === "string") return;
  input.channel = channel;
  if (topic) input.topic = topic;
  await core.pipeline.fromInput(input, { source }, ROUTE);
}

/** 这条 "已接入" 由 Agent 以自己的身份发 (#585): 来源与它平时发消息时相同, 名字取来源名。 */
export async function agentJoined(core: Core, channel: string, uid: string, ref: string, source: SourceRef, topic?: number): Promise<void> {
  await agentSays(core, channel, agentJoinedText(source.name), source, topic);
  core.sockets.toUser(uid, core.users.ownerId(), { t: "agent_joined", channel, ref, name: source.name } satisfies AgentJoinedFrame);
}
