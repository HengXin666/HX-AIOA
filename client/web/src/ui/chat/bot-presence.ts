import { CTX_MENTION_PREFIX, agentWorkParts, agentWorkRail, ctxWorkOf, type CtxChatBot, type PresenceEntry } from "@hx-aioa/protocol";
import { botLabel } from "./agent-kinds";

const isBot = (t: PresenceEntry) => t.id.startsWith(CTX_MENTION_PREFIX);

/**
 * 状态行: Agent (presence.typing 里 id 以 ctx: 开头) 按协议 agentWorkParts 写 "X 工作中" / "X 出错: 原因" / "X 超时: 原因" (#681), 人写 "X 正在输入"; 都没有给空串。
 * rail 为真时工作中的 Agent 已画在工作轨 (#712), 这里只留出错, 超时与人。
 */
export function typingLine(typing: readonly PresenceEntry[], now = Date.now(), rail = false): string {
  const people = typing.filter((t) => !isBot(t)).map((t) => t.name);
  const bots = typing.filter(isBot).filter((t) => !rail || ctxWorkOf(t, now).state !== "working");
  return [...agentWorkParts(bots, now), people.length ? `${people.join(", ")} 正在输入` : ""].filter(Boolean).join(" · ");
}

/** 工作轨的行 (#712): 工作中的 Agent, 文字是上游此刻在做什么 (协议 agentWorkRail)。 */
export const workRail = (typing: readonly PresenceEntry[], now = Date.now()) => agentWorkRail(typing.filter(isBot), now);

/** 页头次行: 列全部在读的机器人 (不只我能 @ 的), 名字与颁发者都用服务端给的; 议题范围的 (#844) 括号里先写 "议题 #N"。 */
export function readersLine(bots: readonly CtxChatBot[] | undefined): string {
  if (!bots?.length) return "";
  const where = (b: CtxChatBot) => (b.topic === undefined ? "" : `议题 #${b.topic}, `);
  return `${bots.map((b) => `${b.name} (${where(b)}${botLabel(b)}, ${b.issuer.name} 接入)`).join(", ")} 在读`;
}
