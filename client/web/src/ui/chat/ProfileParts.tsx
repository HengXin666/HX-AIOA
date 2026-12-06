import { Badge } from "@hx/ui/ui/badge";
import { Item, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemMeta, ItemTitle } from "@hx/ui/ui/item";
import { KitAvatar } from "../kit";
import type { ComponentType, ReactNode } from "react";
import { useChatBots } from "../../core/ctx";
import { useNotifyView } from "../../core/notify";
import { domainOfChat, findProject, projectKeyOf, useProjects } from "../../core/projects";
import { LOCAL_AGENT } from "./agent-kinds";
import { MyLocalAgent } from "./MyLocalAgent";

// 页头资料键的名字 (#412): 右栏标题与它同名
export const PROFILE_GROUP = "群信息";
export const PROFILE_DM = "聊天信息";

/** 页头次行: 群在哪个项目哪个域, 免打扰; 不在项目里不写位置。 */
export function usePlaceLine(channel: string): string {
  const { view } = useProjects();
  const nv = useNotifyView();
  const p = findProject(view, projectKeyOf(view, channel));
  const domain = domainOfChat(view, channel);
  const dname = domain ? p?.domains.find((d) => d.id === domain)?.name : undefined;
  const place = p && !p.builtin ? [p.name, dname].filter(Boolean).join(" / ") : "";
  return [place, nv.modeOf(channel) === "mute" ? "免打扰" : ""].filter(Boolean).join(" · ");
}

/** 本群在读的本地 Agent (#266, #399): 常驻, 先是 "我的本地 Agent" 与一键颁发, 再列谁的在读; 名字与颁发人都用服务端给的。 */
export function CtxBots({ channel, off, Frame }: { channel: string; off: boolean; Frame: ComponentType<{ title: string; children: ReactNode }> }) {
  const bots = useChatBots(channel);
  if (off)
    return (
      <Frame title={LOCAL_AGENT}>
        <p className="text-xs text-muted-foreground">群主关了本地 Agent 读取, 本地 Agent 看不到这个群。</p>
      </Frame>
    );
  if (!bots?.length)
    return (
      <Frame title={LOCAL_AGENT}>
        <MyLocalAgent channel={channel} bots={bots} />
      </Frame>
    );
  return (
    <Frame title={`${LOCAL_AGENT} (${bots.length})`}>
      <MyLocalAgent channel={channel} bots={bots} />
      <ItemGroup className="-mx-2">
        {bots.map((b) => (
          <Item key={b.id} size="sm">
            <ItemMedia>
              <KitAvatar face={{ kind: "agent", brand: b.name }} name={b.name} size="sm" />
            </ItemMedia>
            <ItemContent>
              <ItemTitle>{b.name}</ItemTitle>
              <ItemDescription>{b.issuer.name} 颁发</ItemDescription>
            </ItemContent>
            <ItemMeta>
              <Badge variant="outline" dot={b.canMention ? "success" : undefined}>
                {b.canMention ? "可 @" : "只读"}
              </Badge>
            </ItemMeta>
          </Item>
        ))}
      </ItemGroup>
    </Frame>
  );
}
