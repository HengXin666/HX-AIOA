import { CTX_MENTION_PREFIX, type CtxChatBot } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemMeta, ItemTitle } from "@hx/ui/ui/item";
import { toast } from "sonner";
import { KitAvatar } from "../kit";
import type { ComponentType, ReactNode } from "react";
import { useUser } from "../../app/hooks";
import { ctx, useChatBots } from "../../core/ctx";
import { useNotifyView } from "../../core/notify";
import { domainOfChat, findProject, projectKeyOf, useProjects } from "../../core/projects";
import { BOTS_EMPTY, BOTS_TITLE, botLabel } from "./agent-kinds";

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

/** 结束我接入的 Agent: 吊销它的令牌, 它立刻读不到也发不了 (#534, 用户触发的云 Agent 用完就收)。 */
function EndBot({ channel, bot }: { channel: string; bot: CtxChatBot }) {
  const end = () => ctx.dropBot(channel, bot.id.slice(CTX_MENTION_PREFIX.length)).catch((e: unknown) => void toast.error(e instanceof Error ? e.message : String(e)));
  return (
    <ConfirmDialog
      trigger={
        <Button size="xs" variant="ghost" data-end-bot={bot.id}>
          结束
        </Button>
      }
      title={`结束 ${bot.name}?`}
      description="它马上读不到这个群, 也发不了消息"
      confirmLabel="结束"
      tone="destructive"
      onConfirm={end}
    />
  );
}

/** 读这个群的外接 Agent (#266, #399, #534): 本地 Agent 与用户触发的云 Agent 按种类标; 我接入的可以就地结束。 */
export function CtxBots({ channel, off, Frame }: { channel: string; off: boolean; Frame: ComponentType<{ title: string; children: ReactNode }> }) {
  const bots = useChatBots(channel);
  const me = useUser();
  if (off)
    return (
      <Frame title={BOTS_TITLE}>
        <p className="text-xs text-muted-foreground">群主关了外接读取, Agent 看不到这个群。</p>
      </Frame>
    );
  if (!bots?.length)
    return (
      <Frame title={BOTS_TITLE}>
        <p className="text-xs text-muted-foreground">{BOTS_EMPTY}</p>
      </Frame>
    );
  return (
    <Frame title={`${BOTS_TITLE} (${bots.length})`}>
      <ItemGroup className="-mx-2">
        {bots.map((b) => (
          <Item key={b.id} size="sm">
            <ItemMedia>
              <KitAvatar face={{ kind: "agent", brand: b.name }} name={b.name} size="sm" />
            </ItemMedia>
            <ItemContent>
              <ItemTitle>{b.name}</ItemTitle>
              <ItemDescription>
                {botLabel(b)} · {b.issuer.name} 接入
              </ItemDescription>
            </ItemContent>
            <ItemMeta>
              <Badge variant="outline" dot={b.canMention ? "success" : undefined}>
                {b.canMention ? "可 @" : "只读"}
              </Badge>
            </ItemMeta>
            {b.issuer.id === me?.id && (
              <ItemActions>
                <EndBot channel={channel} bot={b} />
              </ItemActions>
            )}
          </Item>
        ))}
      </ItemGroup>
    </Frame>
  );
}
