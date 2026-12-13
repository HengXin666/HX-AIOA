import { CTX_MENTION_PREFIX, agentWorkParts, type CtxChatBot, type PresenceEntry } from "@hx-aioa/protocol";
import { botLabel } from "./agent-kinds";

const isBot = (t: PresenceEntry) => t.id.startsWith(CTX_MENTION_PREFIX);

/** 状态行: Agent (presence.typing 里 id 以 ctx: 开头) 按协议 agentWorkParts 写 "X 工作中" / "X 出错: 原因" / "X 超时: 原因" (#681), 人写 "X 正在输入"; 都没有给空串。 */
export function typingLine(typing: readonly PresenceEntry[], now = Date.now()): string {
  const people = typing.filter((t) => !isBot(t)).map((t) => t.name);
  return [...agentWorkParts(typing.filter(isBot), now), people.length ? `${people.join(", ")} 正在输入` : ""].filter(Boolean).join(" · ");
}

/** 页头次行: 列全部在读的机器人 (不只我能 @ 的), 名字与颁发者都用服务端给的。 */
export function readersLine(bots: readonly CtxChatBot[] | undefined): string {
  if (!bots?.length) return "";
  return `${bots.map((b) => `${b.name} (${botLabel(b)}, ${b.issuer.name} 颁发)`).join(", ")} 在读`;
}
