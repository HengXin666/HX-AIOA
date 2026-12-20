import { topicAgentCount, type CtxChatBot, type TopicNode } from "@hx-aioa/protocol";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@hx/ui/ui/collapsible";
import { SidebarMenuButton, SidebarMenuSub, SidebarMenuSubButton, SidebarMenuSubItem } from "@hx/ui/ui/sidebar";
import { Bot, ChevronRight } from "lucide-react";
import { useState } from "react";
import { href } from "../../app/router";
import { useChatBots, useFeatured } from "../../core/ctx";
import { AgentChat } from "../chat/MentionDelivery";
import { botBrand } from "../chat/connect/connect-model";
import { KIT_DOT, KitAvatar } from "../kit";

type Open = { bot?: CtxChatBot; name: string };

/**
 * 切点 ui.chat.topic.agents (#861): 侧栏群行下的树, 第一行 "N 个 Agent 在跑" 点开, 下面是进行中的议题 (#号 标题) 与议题里在跑的 Agent
 * (头像, 名字, 第几步或卡点); 点 Agent 与点群成员栏里的 Agent 一样开临时对话 (ui.chat.agent.chat)。数据是协议 topicAgents 的结果。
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
              <Bot className="size-3!" />
              <span>{n} 个 Agent 在跑</span>
            </SidebarMenuButton>
          </CollapsibleTrigger>
        </SidebarMenuSubItem>
        <CollapsibleContent asChild>
          <li className="list-none">{open && <Topics channel={channel} nodes={nodes} onOpen={setChat} />}</li>
        </CollapsibleContent>
        {chat && <AgentChat channel={channel} bot={chat.bot} name={chat.name} onClose={() => setChat(null)} />}
      </SidebarMenuSub>
    </Collapsible>
  );
}

/** 展开后才读本群的 Agent 名单 (头像品牌与临时对话要它)。 */
function Topics({ channel, nodes, onOpen }: { channel: string; nodes: TopicNode[]; onOpen: (o: Open) => void }) {
  const bots = useChatBots(channel) ?? [];
  const featured = useFeatured(channel);
  return (
    <ul className="flex flex-col gap-0.5">
      {nodes.map((t) => (
        <li key={t.key} className="flex flex-col gap-0.5" data-topic={t.key}>
          <span className="truncate px-2 pt-1 text-[11px] text-muted-foreground" title={t.title}>
            {t.title}
          </span>
          <ul className="ml-2 flex flex-col gap-0.5 border-l border-sidebar-border pl-1.5">
            {t.agents.map((a) => {
              const bot = bots.find((b) => b.id === a.id);
              return (
                <SidebarMenuSubItem key={a.id}>
                  <SidebarMenuSubButton
                    size="sm"
                    href={href({ name: "chat", channel })}
                    className="h-auto py-1"
                    title={`${a.name} · ${a.line}`}
                    data-topic-agent={a.id}
                    onClick={(e) => {
                      e.preventDefault();
                      onOpen({ bot, name: bot?.name ?? a.name });
                    }}
                  >
                    <span className="relative shrink-0">
                      <KitAvatar face={{ kind: "agent", brand: bot ? botBrand(bot.product, bot.kind, featured) : a.name }} name={a.name} size="xs" />
                      <span aria-hidden className="absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full ring-2 ring-sidebar" style={{ background: KIT_DOT[a.tone] }} />
                    </span>
                    <span className="flex min-w-0 flex-col leading-tight">
                      <span className="truncate text-xs text-sidebar-foreground">{a.name}</span>
                      <span className="truncate text-[10px] text-muted-foreground">{a.line}</span>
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
