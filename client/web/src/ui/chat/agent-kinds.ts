import { CTX_SOURCE_TYPE, type ChatAgent, type CtxChatBot } from "@hx-aioa/protocol";

// Agent 的两种接入 (#399): 群 Agent 由群主用群密钥接入, 外部 Agent 是成员自己颁发外接令牌的 Agent; 界面用词以这里为准, 令牌页仍叫 "外接令牌"
export const GROUP_AGENT = "群 Agent";
export const EXT_AGENT = "外部 Agent";
export const MY_EXT_AGENT = "我的外部 Agent";
// 我 → 外接令牌 的路径第二段: 打开颁发并把范围预填成这个群
export const ISSUE_ARG_PREFIX = "issue:";

type Source = { id: string; name: string; type?: string };

/** 消息上的身份标: 群 Agent / 外部 Agent · 谁的; 人和其它来源不标。子号拿不到群 Agent 资料时按在听的名字认。 */
export function agentTag(src: Source, agents: readonly Pick<ChatAgent, "sourceId">[] | undefined, listening: readonly string[], bots: readonly CtxChatBot[] | undefined): string | undefined {
  if (src.type === CTX_SOURCE_TYPE) {
    const owner = bots?.find((b) => b.id === src.id)?.issuer.name;
    return owner ? `${EXT_AGENT} · ${owner}的` : EXT_AGENT;
  }
  if (agents?.length ? agents.some((a) => a.sourceId === src.id) : listening.includes(src.name)) return GROUP_AGENT;
  return undefined;
}

/** 群资料 "我的外部 Agent" 一行的说明: 我颁发的在读这个群就列名字。 */
export function myExtLine(bots: readonly CtxChatBot[] | undefined, me: string | undefined): string {
  const mine = (bots ?? []).filter((b) => b.issuer.id === me).map((b) => b.name);
  return mine.length ? `${mine.join(", ")} 在读这个群` : "颁发外接令牌, 让 Codex, Claude Code 读这个群, 被 @ 时回帖";
}

export const issueArg = (channel: string): string => ISSUE_ARG_PREFIX + channel;

/** 外接令牌页的路径段: issue:<群> 是打开颁发并预填这个群, 其它都不是。 */
export function issueChannel(arg: string | undefined): string | null {
  return arg?.startsWith(ISSUE_ARG_PREFIX) && arg.length > ISSUE_ARG_PREFIX.length ? arg.slice(ISSUE_ARG_PREFIX.length) : null;
}
