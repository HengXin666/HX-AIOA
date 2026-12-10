import type { ChatAgent, SourceInfo, SourceRef } from "@hx-aioa/protocol";
import { typeInfo } from "./adapters";
import { AGENT_SOURCE_TYPE } from "./bots";
import type { Core } from "./core";

/** 来源资料 + 当前名字 -> 发言者: 名字取群资料, 改名即时生效; 图标缺失时按来源类型补。 */
export function sourceOf(info: SourceInfo, name: string): SourceRef {
  const source: SourceRef = { id: info.id, name, type: info.type };
  const icon = info.icon ?? typeInfo(info.type)?.icon;
  if (icon) source.icon = icon;
  return source;
}

/** 云 Agent 的发言者: 与它自己发消息时同一个来源, 名字以群资料为准 (与 agentMe 一致)。 */
export function agentOrigin(core: Core, agent: Pick<ChatAgent, "sourceId" | "name">): { source: SourceRef; sourceInfo: SourceInfo | null } {
  const info = core.registry.source(agent.sourceId);
  if (!info) return { source: { id: agent.sourceId, name: agent.name, type: AGENT_SOURCE_TYPE }, sourceInfo: null };
  return { source: sourceOf(info, agent.name), sourceInfo: info };
}
