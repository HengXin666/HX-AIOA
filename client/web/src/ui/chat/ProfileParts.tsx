import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Item, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemMeta, ItemTitle } from "@hx/ui/ui/item";
import { Star } from "lucide-react";
import { KitAvatar } from "../kit";
import { lazy, Suspense, useState, type ComponentType, type ReactNode } from "react";
import { useChats } from "../../app/hooks";
import { chats } from "../../core/chats";
import { useChatBots } from "../../core/ctx";
import { useNotifyView } from "../../core/notify";
import { domainOfChat, findProject, projectKeyOf, useProjects } from "../../core/projects";
import { LOCAL_AGENT } from "./agent-kinds";
import { MyLocalAgent } from "./MyLocalAgent";

const Favorites = lazy(() => import("./Favorites"));
export const PROFILE_GROUP = "群资料";
export const PROFILE_DM = "联系人资料";

/** 右栏标题: 单聊是联系人资料, 其余是群资料。 */
export function useProfileTitle(channel: string): string {
  useChats();
  return chats.meta(channel)?.kind === "dm" ? PROFILE_DM : PROFILE_GROUP;
}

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
              <KitAvatar name={b.name} seed={b.id} size="sm" />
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

/** 收藏入口: 打开收藏, 只列这个会话里的。 */
export function FavEntry({ channel }: { channel: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)} data-fav-entry="">
        <Star />
        收藏的消息
      </Button>
      {open && (
        <Suspense fallback={null}>
          <Favorites side="right" channel={channel} onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </>
  );
}
