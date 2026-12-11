import { Emitter } from "./emitter";

// 打开某个云 Agent 的设置窗口 (#185 #201): 头像菜单, 资料卡, 群资料里的 Agent 都发这个, 消息栏统一弹出 AgentPage
// 窗口按来源 (sourceId, 重新接入后不变) 找 Agent; 只给 keyId 时打开那一刻换算成来源
export type OpenAgent = { channel: string; keyId: string; sourceId?: string; tab?: "access" | "settings" | "runs" };
export const agentBus = new Emitter<OpenAgent>();
