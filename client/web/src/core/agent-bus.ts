import { Emitter } from "./emitter";

// 别处要打开某个群 Agent 的设置 (点头像菜单 "Agent 设置"): 会话页打开群资料, 群资料里弹出这个 Agent 的编辑框
export type OpenAgent = { channel: string; keyId?: string };
export const agentBus = new Emitter<OpenAgent>();

// 群资料还没打开时发出的请求: 记下来, 群资料挂上后取走
let pending: OpenAgent | null = null;
agentBus.on((x) => {
  pending = x;
});
export function takeAgentRequest(channel: string): string | undefined {
  if (!pending || pending.channel !== channel) return undefined;
  const k = pending.keyId;
  pending = null;
  return k;
}
