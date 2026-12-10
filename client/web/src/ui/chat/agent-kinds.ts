import { AGENT_FAMILY_LABEL, CTX_SOURCE_TYPE, agentFamilyLabel, sourceAgentKind, type ChatAgent, type CtxChatBot } from "@hx-aioa/protocol";

// 三种 Agent (#534): 用词从协议 AGENT_KINDS 来; 本地 Agent 与用户触发的云 Agent 拿外接令牌, 定时巡群的云 Agent 拿群密钥。令牌页仍叫 "外接令牌"
export const CLOUD_AGENT = AGENT_FAMILY_LABEL.cloud;
export const LOCAL_AGENT = AGENT_FAMILY_LABEL.local;
// 群资料里读这个群的外接 Agent (本地 Agent 与用户触发的云 Agent) 一段的标题与空态
export const BOTS_TITLE = "读这个群的 Agent";
/** 会话输入卡 + 菜单与群成员 + 里的同一项 (#534 #565)。 */
export const CONNECT_AGENT = "接入 Agent";
export const BOTS_EMPTY = "还没有, 在输入框左边的 + 里接入";
// 群管理的外接读取开关: 管的是拿外接令牌的两种 (本地 Agent, 云 Agent · 用户触发), 不只本地 (#586)
export const CTX_TOGGLE = "允许 Agent 读取";
export const CTX_TOGGLE_SUB = `关掉后${LOCAL_AGENT}与用户触发的${CLOUD_AGENT}都看不到也发不了这个群; 定时巡群不受影响`;

/** 外接机器人是哪种: 本地 Agent / 云 Agent (用户触发的也拿外接令牌)。 */
export const botLabel = (b: Pick<CtxChatBot, "kind">): string => agentFamilyLabel(b.kind);

type Source = { id: string; name: string; type?: string; kind?: string };

/** 消息上的身份标: 云 Agent / 本地 Agent · 谁的; 种类先看消息来源上盖的 (#586), 旧消息再查在读列表, 都认不出写 Agent, 不冒充本地; 人和其它来源不标。子号拿不到云 Agent 资料时按在听的名字认。 */
export function agentTag(src: Source, agents: readonly Pick<ChatAgent, "sourceId">[] | undefined, listening: readonly string[], bots: readonly CtxChatBot[] | undefined): string | undefined {
  const kind = sourceAgentKind(src);
  if (src.type === CTX_SOURCE_TYPE) {
    const bot = bots?.find((b) => b.id === src.id);
    const label = agentFamilyLabel(kind ?? bot?.kind);
    return bot ? `${label} · ${bot.issuer.name}的` : label;
  }
  if (kind || (agents?.length ? agents.some((a) => a.sourceId === src.id) : listening.includes(src.name))) return CLOUD_AGENT;
  return undefined;
}
