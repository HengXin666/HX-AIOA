import { CTX_MENTION_PREFIX, kindTitle, type CtxChatBot } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { kitToast } from "../kit/feedback";
import { KitAvatar, KitRow, KitRowGroup, KitConfirm } from "../kit";
import type { ComponentType, ReactNode } from "react";
import { useUser } from "../../app/hooks";
import { ctx, useChatBots, useFeatured } from "../../core/ctx";
import { useNotifyView } from "../../core/notify";
import { domainOfChat, findProject, projectKeyOf, useProjects } from "../../core/projects";
import { BOTS_EMPTY, BOTS_TITLE } from "./agent-kinds";
import { shownBrand } from "./connect/connect-model";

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
  const end = () => ctx.dropBot(channel, bot.id.slice(CTX_MENTION_PREFIX.length)).catch((e: unknown) => void kitToast.error(e instanceof Error ? e.message : String(e)));
  return (
    <KitConfirm
      trigger={
        <Button size="xs" variant="ghost" data-end-bot={bot.id}>
          结束
        </Button>
      }
      title={`结束 ${bot.name}?`}
      description="它马上读不到这个群, 也发不了消息"
      action="结束"
      danger
      onConfirm={end}
    />
  );
}

/** 读这个群的外接 Agent (#266, #399, #534, #586): 按种类与模式标, 头像按点的产品画品牌, 同产品多个靠名字分; 我接入的可以就地结束。 */
export function CtxBots({ channel, off, Frame }: { channel: string; off: boolean; Frame: ComponentType<{ title: string; children: ReactNode }> }) {
  const bots = useChatBots(channel);
  const featured = useFeatured(channel);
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
      <KitRowGroup empty={false}>
        {bots.map((b) => (
          <KitRow
            key={b.id}
            size="sm"
            title={b.name}
            media={<KitAvatar face={{ kind: "agent", brand: b.product ? (shownBrand(b.kind, b.product, featured) ?? false) : b.name }} name={b.name} size="sm" />}
            sub={`${kindTitle(b.kind)} · ${b.issuer.name} 接入`}
            badges={[{ text: b.canMention ? "可 @" : "只读", tone: b.canMention ? "success" : undefined }]}
            reveal="hover"
            actions={b.issuer.id === me?.id && <EndBot channel={channel} bot={b} />}
          />
        ))}
      </KitRowGroup>
    </Frame>
  );
}
