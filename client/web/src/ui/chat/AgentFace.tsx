import type { AgentFace as Resolved } from "@hx-aioa/protocol";
import { useChatBots, useChatPolls } from "../../core/ctx";
import { saveFace } from "../../core/face-save";
import { KitAvatar, KitAvatarEdit, type KitAvatarSize } from "../kit";
import { agentKitFace } from "./connect/connect-model";

// 接入 Agent 的头像 (#711): 服务端经切点 agent.face 解析好 (设的图 > 生成的头像 > 单独展示的产品 > 空), 这里只画; 空时是 KitAvatar 按来源 id 组合的兜底 (#757)
export { agentKitFace };

/** 本群在读名单里按来源 id 查: 外接令牌是 ctx:<id>, 定时巡群是 sourceId; 名单还没读到或已移出时给 undefined (画兜底)。 */
export function useAgentFace(channel: string, sourceId: string): Resolved | undefined {
  const bots = useChatBots(channel);
  const polls = useChatPolls(channel);
  return bots?.find((b) => b.id === sourceId)?.face ?? polls?.find((p) => p.sourceId === sourceId)?.face;
}

export function AgentFaceView({ face, name, size = "lg", seed }: { face: Resolved | undefined; name: string; size?: KitAvatarSize; seed?: string }) {
  return <KitAvatar face={agentKitFace(face, seed)} name={name} size={size} />;
}

export function AgentFace({ channel, sourceId, name, size }: { channel: string; sourceId: string; name: string; size?: KitAvatarSize }) {
  return <AgentFaceView face={useAgentFace(channel, sourceId)} name={name} size={size} seed={sourceId} />;
}

/** 群主在定时巡群的 Agent 设置里点头像换图 (#711): 存成它的发送者头像, 服务端随在读名单解析下发。 */
export function AgentFaceEdit({ channel, sourceId, name }: { channel: string; sourceId: string; name: string }) {
  return <KitAvatarEdit face={agentKitFace(useAgentFace(channel, sourceId), sourceId)} name={name} label="Agent 头像" onSave={(img) => saveFace({ kind: "sender", sid: sourceId }, img)} />;
}
