import { Emitter } from "./emitter";

// 打开某个群 Agent 的设置页 (#185): 头像菜单, 资料卡, 群资料里的 Agent 都发这个, 消息栏统一弹出 AgentPage
export type OpenAgent = { channel: string; keyId: string };
export const agentBus = new Emitter<OpenAgent>();

