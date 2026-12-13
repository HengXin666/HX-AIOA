import { CTX_MENTION_PREFIX, kindTitle, type AgentFeatured, type CtxChatBot } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { kitToast } from "../kit/feedback";
import { KitAvatar, KitRow, KitConfirm } from "../kit";
import { useUser } from "../../app/hooks";
import { ctx } from "../../core/ctx";
import { useNotifyView } from "../../core/notify";
import { domainOfChat, findProject, projectKeyOf, useProjects } from "../../core/projects";
import { botBrand } from "./connect/connect-model";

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
        <Button size="xs" variant="destructive" data-end-bot={bot.id}>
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

/** 群里的 Agent 里外接令牌的一行 (#266 #534 #586 #591 #641): 头像按产品画品牌, 次行写种类与谁接入, 同产品多个靠名字分; 我接入的行点开管理, 行尾仍常显 "结束" (同安卓)。 */
export function CtxBotRow({ channel, bot: b, featured, onManage, targetName }: { channel: string; bot: CtxChatBot; featured: AgentFeatured | null; onManage?: () => void; targetName?: string }) {
  const me = useUser();
  const mine = b.issuer.id === me?.id;
  return (
    <KitRow
      size="sm"
      title={b.name}
      media={<KitAvatar face={{ kind: "agent", brand: botBrand(b.product, b.kind, featured) }} name={b.name} size="sm" />}
      sub={`${kindTitle(b.kind)} · ${b.issuer.name} 接入${targetName ? ` · ${targetName}` : ""}`}
      badges={[b.joined ? { text: b.canMention ? "可 @" : "只读", tone: b.canMention ? "success" : undefined } : { text: "未接入" }]}
      onOpen={mine ? onManage : undefined}
      actions={mine && <EndBot channel={channel} bot={b} />}
    />
  );
}
