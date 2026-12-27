import { agentWorkOf, topicAgentCount, type CtxChatBot, type TopicAgent, type TopicNode } from "@hx-aioa/protocol";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@hx/ui/ui/collapsible";
import { SidebarMenuButton, SidebarMenuSub, SidebarMenuSubButton, SidebarMenuSubItem } from "@hx/ui/ui/sidebar";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { usePresence } from "../../app/hooks";
import { href, link } from "../../app/router";
import { NavLink } from "../../app/nav-link";
import { revealOnSame } from "../chat/reveal";
import { useChatBots } from "../../core/ctx";
import { AgentChat } from "../chat/MentionDelivery";
import { AgentFaceView } from "../chat/AgentFace";
import { ToneBar } from "../chat/AgentWork";
import { AgentIcon, KIT_DOT, KIT_TEXT } from "../kit";
import { agentGlance, cardWork, type AgentGlance } from "./agent-glance";
import { topicStore } from "./topic-tree";

/** 树里一个 Agent 的一眼进度: 议题里的用它在这个议题的那张卡, 回复群里 @ 的用 hxoa 心跳进度; 都配上 presence 的此刻动态 (#1282)。 */
function glanceOf(channel: string, a: TopicAgent, bot: CtxChatBot | undefined, live: string | undefined): AgentGlance {
  const card = a.seq === undefined ? undefined : topicStore.cards(channel).find((m) => m.seq === a.seq && m.source === a.id)?.card;
  const w = card ? cardWork(a.id, card, live) : bot?.progress ? agentWorkOf({ bot: { id: a.id, progress: bot.progress }, cards: [], ...(live ? { live } : {}) }) : null;
  return agentGlance(a, w, live);
}

type Open = { bot?: CtxChatBot; name: string; at?: number };

/**
 * 切点 ui.chat.topic.agents (#861): 侧栏群行下的树, 第一行 "N 个 Agent 在跑" 点开, 下面是进行中的议题 (#号 标题) 与议题里在跑的 Agent
 * (头像, 名字, 第几步或卡点); 点议题标题进群定位到它的进度卡并亮一下; 点 Agent 与点群右栏里的 Agent 一样开临时对话 (ui.chat.agent.chat),
 * 弹层里 "在群里查看" 定位到它在这个议题的进度卡。数据是协议 topicAgents 的结果。
 */
export function TopicTree({ channel, nodes, open, onToggle }: { channel: string; nodes: TopicNode[]; open: boolean; onToggle: () => void }) {
  const [chat, setChat] = useState<Open | null>(null);
  const n = topicAgentCount(nodes);
  if (!n) return null;
  return (
    <Collapsible open={open} onOpenChange={onToggle} asChild>
      <SidebarMenuSub className="mr-0 gap-0.5 pr-0" data-topic-tree={channel}>
        <SidebarMenuSubItem>
          <CollapsibleTrigger asChild>
            <SidebarMenuButton size="sm" className="h-6 text-[11px] text-muted-foreground" aria-label={`${n} 个 Agent 在跑, ${open ? "收起" : "展开"}`}>
              <ChevronRight className={`size-3! transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`} />
              <AgentIcon className="size-3!" />
              <span>{n} 个 Agent 在跑</span>
            </SidebarMenuButton>
          </CollapsibleTrigger>
        </SidebarMenuSubItem>
        <CollapsibleContent asChild>
          <li className="list-none">{open && <Topics channel={channel} nodes={nodes} onOpen={setChat} />}</li>
        </CollapsibleContent>
        {chat && <AgentChat channel={channel} bot={chat.bot} name={chat.name} at={chat.at} onClose={() => setChat(null)} />}
      </SidebarMenuSub>
    </Collapsible>
  );
}

/** 展开后才读本群的 Agent 名单 (头像品牌与临时对话要它)。 */
function Topics({ channel, nodes, onOpen }: { channel: string; nodes: TopicNode[]; onOpen: (o: Open) => void }) {
  const bots = useChatBots(channel) ?? [];
  const typing = usePresence(channel).typing;
  return (
    <ul className="flex flex-col gap-0.5">
      {nodes.map((t) => (
        <li key={t.key} className="flex flex-col gap-0.5" data-topic={t.key}>
          {t.seq === undefined ? (
            <span className="truncate px-2 pt-1 text-[11px] text-muted-foreground" title={t.title}>
              {t.title}
            </span>
          ) : (
            <NavLink href={link("chat", channel, String(t.seq))} onNav={() => revealOnSame(link("chat", channel, String(t.seq)), { channel }, t.seq!)} className="truncate rounded-sm px-2 pt-1 text-[11px] text-muted-foreground hover:text-sidebar-foreground hover:underline" title={`${t.title} · 在群里查看进度卡`} data-topic-open={t.key}>
              {t.title}
            </NavLink>
          )}
          <ul className="ml-2 flex flex-col gap-0.5 border-l border-sidebar-border pl-1.5">
            {t.agents.map((a) => {
              const bot = bots.find((b) => b.id === a.id);
              const g = glanceOf(channel, a, bot, typing.find((p) => p.id === a.id)?.work?.live);
              return (
                <SidebarMenuSubItem key={a.id}>
                  <SidebarMenuSubButton
                    size="sm"
                    href={href({ name: "chat", channel })}
                    className="h-auto py-1"
                    title={`${a.name} · ${g.label} · ${g.line}`}
                    data-topic-agent={a.id}
                    data-topic-state={g.tone}
                    onClick={(e) => {
                      e.preventDefault();
                      onOpen({ bot, name: bot?.name ?? a.name, ...(a.seq !== undefined ? { at: a.seq } : {}) });
                    }}
                  >
                    <span className="relative shrink-0 self-start">
                      <AgentFaceView face={bot?.face} name={a.name} size="xs" seed={bot?.id ?? a.name} />
                      <span aria-hidden className={`absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-sidebar ${g.live ? "animate-pulse motion-reduce:animate-none" : ""}`} style={{ background: KIT_DOT[g.tone] }} />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5 leading-tight">
                      <span className="truncate text-xs text-sidebar-foreground">{a.name}</span>
                      <span className="truncate text-[10px] text-muted-foreground">
                        <span className={`font-medium ${KIT_TEXT[g.tone]}`}>{g.label}</span>
                        {g.line && ` · ${g.line}`}
                      </span>
                      {g.ratio !== undefined && <ToneBar ratio={g.ratio} tone={g.tone} label={g.line} className="h-1 w-full" />}
                    </span>
                  </SidebarMenuSubButton>
                </SidebarMenuSubItem>
              );
            })}
          </ul>
        </li>
      ))}
    </ul>
  );
}
