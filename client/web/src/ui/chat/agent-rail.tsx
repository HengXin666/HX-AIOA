import { agentWorkBusy, type CtxChatBot, type PresenceEntry, type ProgressCard } from "@hx-aioa/protocol";
import { useState, type ReactNode } from "react";
import type { ChatAgentRailItem } from "../chat-view";
import { AgentFace } from "./AgentFace";
import { workOf } from "./AgentWork";
import { workRail } from "./bot-presence";
import { AgentChat } from "./MentionDelivery";

// 工作中控件的一行 (#1064): 群聊胶囊, 议题胶囊与侧栏左下全局入口同一份模型, 点一行开同一个和它的窗口
export type AgentRailRow = ChatAgentRailItem & { channel: string; bot?: CtxChatBot };

/**
 * 一个群里工作中的 Agent 行: 在线状态里在干活的, 加上 idle 为真时在读但有在做 / 需要你看的进度卡的 (#779)。
 * 每行带它的活 (进度卡或此刻进度) 与在读名单里的它 (有它才能开窗口)。
 */
export function railRows(channel: string, typing: readonly PresenceEntry[], bots: readonly CtxChatBot[] | undefined, cards: readonly { from: string; card: ProgressCard }[], idle = true): AgentRailRow[] {
  const live = workRail(typing);
  const quiet = idle ? (bots ?? []).filter((b) => b.joined && !live.some((r) => r.id === b.id)).map((b) => ({ id: b.id, name: b.name, text: "", live: false })) : [];
  return [...live.map((r) => ({ ...r, running: true })), ...quiet.map((r) => ({ ...r, running: false }))].flatMap(({ running, ...r }) => {
    const bot = bots?.find((b) => b.id === r.id);
    const work = workOf(bot, r.id, cards, r.live ? r.text.slice(r.name.length).replace(/^[:：\s]+/, "") : "");
    if (!running && !(work && agentWorkBusy(work))) return [];
    return [{ id: r.id, name: r.name, text: r.text, work, running: running || work?.state.key === "working", face: <AgentFace channel={channel} sourceId={r.id} name={r.name} size="sm" />, channel, ...(bot ? { bot } : {}) }];
  });
}

/** 点一行开和它的窗口 (AgentChat): 返回给行挂 onOpen 的函数与窗口本身; 在读名单里没它的行用 fallback (如进那个群)。 */
export function useAgentTalk(): [(rows: AgentRailRow[], fallback?: (r: AgentRailRow) => (() => void) | undefined) => AgentRailRow[], ReactNode] {
  const [talk, setTalk] = useState<{ channel: string; bot: CtxChatBot } | null>(null);
  const withOpen = (rows: AgentRailRow[], fallback?: (r: AgentRailRow) => (() => void) | undefined) =>
    rows.map((r) => {
      const bot = r.bot;
      const onOpen = bot ? () => setTalk({ channel: r.channel, bot }) : fallback?.(r);
      return onOpen ? { ...r, onOpen } : r;
    });
  const dialog = talk && <AgentChat channel={talk.channel} bot={talk.bot} name={talk.bot.name} onClose={() => setTalk(null)} />;
  return [withOpen, dialog];
}
