import { CTX_MENTION_PREFIX, type CtxChatBot, type PresenceEntry } from "@hx-aioa/protocol";
import { LOCAL_AGENT } from "./agent-kinds";

// 本地 Agent (成员颁发外接令牌的) 的身份词; 安卓 CTX_TAG 跟进 (#399)
export const CTX_TAG = LOCAL_AGENT;

const isBot = (t: PresenceEntry) => t.id.startsWith(CTX_MENTION_PREFIX);

/** 状态行: 本地 Agent (presence.typing 里 id 以 ctx: 开头, /ctx/working) 写 "X 处理中", 人写 "X 正在输入"; 都没有给空串。 */
export function typingLine(typing: readonly PresenceEntry[]): string {
  const bots = typing.filter(isBot).map((t) => t.name);
  const people = typing.filter((t) => !isBot(t)).map((t) => t.name);
  return [bots.length ? `${bots.join(", ")} 处理中` : "", people.length ? `${people.join(", ")} 正在输入` : ""].filter(Boolean).join(" · ");
}

/** 页头次行: 列全部在读的机器人 (不只我能 @ 的), 名字与颁发者都用服务端给的。 */
export function readersLine(bots: readonly CtxChatBot[] | undefined): string {
  if (!bots?.length) return "";
  return `${bots.map((b) => `${b.name} (${CTX_TAG}, ${b.issuer.name} 颁发)`).join(", ")} 在读`;
}
