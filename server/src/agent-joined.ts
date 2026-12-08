import { agentJoinedText, type AgentJoinedFrame, type RouteInfo } from "@hx-aioa/protocol";
import { messageInput } from "./api-events";
import type { Core } from "./core";

// 接入完成 (#534): 凭据第一次被用上时在群里说一句, 不响铃; 再给颁发人推一帧, 接入弹窗据此结束等待
const SOURCE = { id: "system:agent-joined", name: "接入", icon: "plug" };
const ROUTE: RouteInfo = { action: "silent", channels: ["ws"], reason: "Agent 接入" };

export async function agentJoined(core: Core, channel: string, uid: string, ref: string, name: string): Promise<void> {
  const input = messageInput({ text: agentJoinedText(name) });
  if (typeof input !== "string") {
    input.channel = channel;
    await core.pipeline.fromInput(input, { source: SOURCE }, ROUTE);
  }
  core.sockets.toUser(uid, core.users.ownerId(), { t: "agent_joined", channel, ref, name } satisfies AgentJoinedFrame);
}
