import { CLOUD_AGENT_PLUGIN, CTX_MENTION_PREFIX, PATH_CHAT_MENTION_STATUS, connectTargetPath, kindTitle, mentionStatusLine, type CtxChatBot, type MentionDeliveries, type MentionDelivery } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { CircleAlert, CircleCheck, Clock, ExternalLink } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { usePresence, useUser } from "../../app/hooks";
import { api, fill } from "../../core/auth";
import { useChatBots, useFeatured } from "../../core/ctx";
import { openTarget } from "../../core/nav";
import { KitAvatar, KitNotice, KitOverlay, KitQuiet, KitRow, KitRowGroup, type KitBadge } from "../kit";
import { TargetChat } from "./connect/ConnectLive";
import { botBrand } from "./connect/connect-model";

// 等它来取时隔多久再问一次, 最多问几次 (#661); 只在消息还在屏上时问
const POLL_MS = 4000;
const POLL_MAX = 8;
const ICON: Record<MentionDelivery["state"], ReactNode> = {
  delivered: <CircleCheck className="size-3 text-sem-success" />,
  waiting: <Clock className="size-3 text-muted-foreground" />,
  failed: <CircleAlert className="size-3 text-sem-danger" />,
};
export const NOT_JOINED = "未接入";
const PRIVATE_CHAT = "只有接入它的人能看它的对话; 在群里 @ 它说事, 它在群里回复。";
const GROUP_CHAT = "它在群里回复, 没有单独的对话; 在群里 @ 它说事。";
const NO_GROUP_AT = "它不收群里的 @, 只接接入它的人在对话里说的需求。";

/** 这条消息里 @ 到的外接 Agent 各自的投递状态 (切点 agent.mention.status); 有等它来取的就隔一会儿再问。 */
export function useMentionDeliveries(channel: string, seq: number, on: boolean): MentionDelivery[] | null {
  const [items, setItems] = useState<MentionDelivery[] | null>(null);
  useEffect(() => {
    if (!on) return;
    let live = true;
    let n = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = () =>
      void api<MentionDeliveries>(fill(PATH_CHAT_MENTION_STATUS, channel, String(seq))).then(
        (r) => {
          if (!live) return;
          setItems(r.items);
          if (r.items.some((d) => d.state === "waiting") && ++n < POLL_MAX) timer = setTimeout(ask, POLL_MS);
        },
        () => live && setItems([]),
      );
    ask();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [channel, seq, on]);
  return items;
}

/** 消息上 @ 了哪些外接 Agent (ctx:<id>), 自己发的才查投递状态。 */
export const ctxMentions = (mentions: readonly string[] | undefined): string[] => (mentions ?? []).filter((m) => m.startsWith(CTX_MENTION_PREFIX));

/** 切点 ui.chat.mention.status (#661): 自己发的 @ 消息下面一行, 每个 @ 的 Agent 一颗 "@名字 · 已送达 / 等它来取 / 送达失败: 原因"; 点开临时对话。 */
export function MentionDeliveryLine({ channel, seq }: { channel: string; seq: number }) {
  const items = useMentionDeliveries(channel, seq, true);
  const bots = useChatBots(channel);
  const [open, setOpen] = useState<MentionDelivery | null>(null);
  if (!items?.length) return null;
  const bot = open ? bots?.find((b) => b.id === open.id) : undefined;
  return (
    <div className="mt-1 flex flex-wrap justify-end gap-1" data-mention-delivery="">
      {items.map((d) => (
        <Button key={d.id} type="button" size="xs" variant="ghost" className="h-auto gap-1 rounded-full bg-muted/50 px-2 py-0.5 text-[11px] font-normal text-muted-foreground" onClick={() => setOpen(d)} data-mention-state={d.state} title={mentionStatusLine(d)}>
          {ICON[d.state]}
          <span className="max-w-72 truncate">
            @{d.name} · <span className={d.state === "failed" ? "text-sem-danger" : ""}>{mentionStatusLine(d)}</span>
          </span>
        </Button>
      ))}
      {open && <AgentChat channel={channel} bot={bot} name={open.name} status={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

/**
 * 切点 ui.chat.agent.chat (#661, 对标企业微信 / QQ 点群里的机器人): 临时窗口, 顶上是投递状态 (从 @ 进来时), 接了网关账号且是我接入的就地嵌和它的直接对话,
 * 另给 "打开完整对话" 去云 Agent 页; 别人接入的或没有单独对话的只说在群里 @ 它。
 */
export function AgentChat({ channel, bot, name, status, onClose }: { channel: string; bot?: CtxChatBot; name?: string; status?: MentionDelivery; onClose: () => void }) {
  const me = useUser();
  const featured = useFeatured(channel);
  const target = bot?.target && bot.issuer.id === me?.id ? bot.target : undefined;
  const title = bot?.name ?? name ?? "";
  // 嵌的对话里 Agent 用网关账号自己的名字, 次行写明是哪个账号, 免得以为是另一个 Agent
  const [account, setAccount] = useState<string | null>(null);
  const open = target ? () => (onClose(), openTarget({ to: "plugin", plugin: CLOUD_AGENT_PLUGIN, path: connectTargetPath(target) })) : undefined;
  return (
    <KitOverlay
      open
      onClose={onClose}
      title={title}
      description={bot ? `${kindTitle(bot.kind)} · ${bot.issuer.name} 接入${bot.joined ? "" : ` · ${NOT_JOINED}`}${account && account !== title ? ` · 网关账号 ${account}` : ""}` : undefined}
      size={target ? "full" : "md"}
      focusBody
      bodyClass={target ? "min-h-0 flex-1 gap-3" : "gap-3"}
      testId="agent-chat"
      footer={
        open && (
          <Button type="button" variant="ghost" size="sm" onClick={open} data-agent-chat-open="">
            <ExternalLink />
            打开完整对话
          </Button>
        )
      }
    >
      {status && (
        <KitNotice tone={status.state === "failed" ? "danger" : status.state === "delivered" ? "success" : "muted"} icon={ICON[status.state]}>
          {mentionStatusLine(status)}
        </KitNotice>
      )}
      {target ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border/60" data-agent-chat-conv="">
          <TargetChat target={target} onAccount={(a) => setAccount(a?.name || null)} />
        </div>
      ) : (
        <KitQuiet icon={<KitAvatar face={{ kind: "agent", brand: bot ? botBrand(bot.product, bot.kind, featured) : true }} name={title} size="sm" />}>{bot && !bot.canMention ? NO_GROUP_AT : bot?.target ? PRIVATE_CHAT : GROUP_CHAT}</KitQuiet>
      )}
    </KitOverlay>
  );
}

/**
 * 切点 ui.chat.rail.agents (#661, 对标企业微信 / QQ 群成员栏里的机器人): 右栏成员段最前面列本群已接入的外接 Agent, 头像, 显示名, 处理中 / 在线 / 离线, 种类标;
 * 我接入但还没接入成功的灰显 "未接入"; 点一行弹出临时对话 (AgentChat)。
 */
export function RailAgents({ channel }: { channel: string }) {
  const bots = useChatBots(channel);
  const featured = useFeatured(channel);
  const pres = usePresence(channel);
  const [open, setOpen] = useState<CtxChatBot | null>(null);
  if (!bots?.length) return null;
  const busy = new Set(pres.typing.map((p) => p.id));
  const on = new Set(pres.listening.map((p) => p.id));
  const state = (b: CtxChatBot): KitBadge => (!b.joined ? { text: NOT_JOINED } : busy.has(b.id) ? { text: "处理中", tone: "primary" } : on.has(b.id) ? { text: "在线", tone: "success" } : { text: "离线" });
  return (
    <>
      <KitRowGroup empty={false}>
        {[...bots].sort((a, b) => Number(b.joined) - Number(a.joined)).map((b) => (
          <KitRow
            key={b.id}
            size="sm"
            title={b.name}
            sub={`${kindTitle(b.kind)} · ${b.issuer.name} 接入`}
            media={<KitAvatar face={{ kind: "agent", brand: botBrand(b.product, b.kind, featured) }} name={b.name} size="sm" />}
            badges={[state(b)]}
            onOpen={() => setOpen(b)}
            attrs={{ "data-rail-agent": b.joined ? "joined" : "pending" }}
          />
        ))}
      </KitRowGroup>
      {open && <AgentChat channel={channel} bot={open} onClose={() => setOpen(null)} />}
    </>
  );
}
