import { CTX_SOURCE_TYPE, type ChatAgent, type CtxChatBot } from "@hx-aioa/protocol";
import { CLOUD_AGENT_LABEL } from "../../core/constants";

// Agent 的两种接入 (#399, 主人 2026-12-05 定名): 云 Agent 是 Agent 助理模式, 群主用群密钥接入 (长期 key, 轮询 chat-agent/next);
// 本地 Agent 是成员在自己电脑上跑的 Codex, Claude Code 等, 用自己颁发的外接令牌 (临时令牌, hxaioa ctx listen)。界面用词以这里为准, 令牌页仍叫 "外接令牌"
export const CLOUD_AGENT = CLOUD_AGENT_LABEL;
export const LOCAL_AGENT = "本地 Agent";
export const MY_LOCAL_AGENT = "我的本地 Agent";
// 我 → 外接令牌 的路径第二段: 打开颁发并把范围预填成这个群
export const ISSUE_ARG_PREFIX = "issue:";

type Source = { id: string; name: string; type?: string };

/** 消息上的身份标: 云 Agent / 本地 Agent · 谁的; 人和其它来源不标。子号拿不到云 Agent 资料时按在听的名字认。 */
export function agentTag(src: Source, agents: readonly Pick<ChatAgent, "sourceId">[] | undefined, listening: readonly string[], bots: readonly CtxChatBot[] | undefined): string | undefined {
  if (src.type === CTX_SOURCE_TYPE) {
    const owner = bots?.find((b) => b.id === src.id)?.issuer.name;
    return owner ? `${LOCAL_AGENT} · ${owner}的` : LOCAL_AGENT;
  }
  if (agents?.length ? agents.some((a) => a.sourceId === src.id) : listening.includes(src.name)) return CLOUD_AGENT;
  return undefined;
}

/** 群资料 "我的本地 Agent" 一行的说明: 我颁发的在读这个群就列名字。 */
export function myExtLine(bots: readonly CtxChatBot[] | undefined, me: string | undefined): string {
  const mine = (bots ?? []).filter((b) => b.issuer.id === me).map((b) => b.name);
  return mine.length ? `${mine.join(", ")} 在读这个群` : "颁发外接令牌, 让 Codex, Claude Code 读这个群, 被 @ 时回帖";
}

export const issueArg = (channel: string): string => ISSUE_ARG_PREFIX + channel;

/** 外接令牌页的路径段: issue:<群> 是打开颁发并预填这个群, 其它都不是。 */
export function issueChannel(arg: string | undefined): string | null {
  return arg?.startsWith(ISSUE_ARG_PREFIX) && arg.length > ISSUE_ARG_PREFIX.length ? arg.slice(ISSUE_ARG_PREFIX.length) : null;
}
