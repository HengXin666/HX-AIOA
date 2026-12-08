import { AGENT_FAMILY_LABEL, AGENT_KINDS, CTX_SOURCE_TYPE, type ChatAgent, type CtxChatBot } from "@hx-aioa/protocol";

// 三种 Agent (#534): 用词从协议 AGENT_KINDS 来; 本地 Agent 与用户触发的云 Agent 拿外接令牌, 定时巡群的云 Agent 拿群密钥。令牌页仍叫 "外接令牌"
export const CLOUD_AGENT = AGENT_FAMILY_LABEL.cloud;
export const LOCAL_AGENT = AGENT_FAMILY_LABEL.local;
export const MY_LOCAL_AGENT = "我的本地 Agent";
// 我 → 外接令牌 的路径第二段: 打开颁发并把范围预填成这个群 (深链接; 群里接入走输入卡 + 菜单)
export const ISSUE_ARG_PREFIX = "issue:";

type Source = { id: string; name: string; type?: string };

/** 消息上的身份标: 云 Agent / 本地 Agent · 谁的; 人和其它来源不标。子号拿不到云 Agent 资料时按在听的名字认。 */
export function agentTag(src: Source, agents: readonly Pick<ChatAgent, "sourceId">[] | undefined, listening: readonly string[], bots: readonly CtxChatBot[] | undefined): string | undefined {
  if (src.type === CTX_SOURCE_TYPE) {
    const bot = bots?.find((b) => b.id === src.id);
    const label = AGENT_FAMILY_LABEL[AGENT_KINDS[bot?.kind ?? "local"].family];
    return bot ? `${label} · ${bot.issuer.name}的` : label;
  }
  if (agents?.length ? agents.some((a) => a.sourceId === src.id) : listening.includes(src.name)) return CLOUD_AGENT;
  return undefined;
}

/** 群资料 "我的本地 Agent" 一行的说明: 我颁发的在读这个群就列名字。 */
export function myExtLine(bots: readonly CtxChatBot[] | undefined, me: string | undefined): string {
  const mine = (bots ?? []).filter((b) => b.issuer.id === me).map((b) => b.name);
  return mine.length ? `${mine.join(", ")} 在读这个群` : "在输入框 + 菜单里 \"接入 Agent\", 让 Codex, Claude Code 读这个群";
}

/** 外接令牌页的路径段: issue:<群> 是打开颁发并预填这个群, 其它都不是。 */
export function issueChannel(arg: string | undefined): string | null {
  return arg?.startsWith(ISSUE_ARG_PREFIX) && arg.length > ISSUE_ARG_PREFIX.length ? arg.slice(ISSUE_ARG_PREFIX.length) : null;
}
