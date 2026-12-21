import { AGENT_FAMILY_LABEL, CLOUD_MODE_TAB, type AgentKind } from "./agent-kinds";
import { pollAtNote, type CtxAgentMode, type CtxChatBot } from "./ctx";

// 两端列 Agent 的行的次行 (#877 盲审, 切点 ui.chat.agents.line): 统一 "接入人 · 类型 · 触发方式" (再接分组里组头没写的段), 状态只在行尾一个胶囊, 额度在下面一行
// 入参 { who, kind, trigger, more }, 结果 一行字; core: agentLine。安卓 proto AgentKinds.rowLine 同规则 (AgentKindsTest)
export const POINT_AGENTS_LINE = "ui.chat.agents.line";
export const AGENT_LINE_SEP = " · ";
export const AGENT_OWNER_WHO = "群主";
export const AGENT_ME_WHO = "我";
// 外接令牌按接入方式: 桥接 (经网关收 @), @ 触发 (自己监听), 只读 (不收 @)
export const AGENT_TRIGGER_LABEL: Record<CtxAgentMode, string> = { bridge: "桥接", readwrite: "@ 触发", readonly: "只读" };
// 额度在行下面只占一行 (两端同)
export const AGENT_QUOTA_LINES = 1;
const UNKNOWN_KIND = "Agent";

export type AgentLineIn = { who: string; kind?: AgentKind; trigger: string; more?: string };
const typeOf = (k?: AgentKind): string => (!k ? UNKNOWN_KIND : k === "local" ? AGENT_FAMILY_LABEL.local : AGENT_FAMILY_LABEL.cloud);

/** 切点 ui.chat.agents.line 的 core: "小红 接入 · 云 Agent · 桥接 · 主账号"。 */
export const agentLine = (x: AgentLineIn): string => [`${x.who} 接入`, typeOf(x.kind), x.trigger, x.more].filter(Boolean).join(AGENT_LINE_SEP);
/** 外接令牌的触发方式; 旧服务端没给 mode 时按能不能 @ 推。 */
export const botTrigger = (b: Pick<CtxChatBot, "mode" | "canMention">): string => AGENT_TRIGGER_LABEL[b.mode ?? (b.canMention ? "readwrite" : "readonly")];
/** 定时巡群的触发方式: "定时巡群 · 即时收 @" / "定时巡群 · 定时收 @"。 */
export const pollTrigger = (relays: boolean): string => `${CLOUD_MODE_TAB.poll}${AGENT_LINE_SEP}${pollAtNote(relays)}`;
