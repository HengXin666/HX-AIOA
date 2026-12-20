import { POINT_RAIL_AGENT_MENU, MENTION_AGENT_PREFIX, AGENT_NOT_JOINED, CTX_WORK_LABEL, pollAtNote, pollChatNote, ctxWorkOf, agentChatNote, mentionEcho, MENTION_STATE_LABEL, CLOUD_AGENT_PLUGIN, CTX_MENTION_PREFIX, ctxBotMentionable, ctxBotTag, pollListening, ctxOnlineOf, PATH_CHAT_MENTION_STATUS, connectTargetPath, navHref, kindTitle, mentionPending, mentionStatusLine, type CtxChatBot, type CtxPollAgent, type MentionDeliveries, type MentionDelivery } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { ChevronRight, CircleAlert, CircleCheck, Clock, Copy, Ellipsis, ExternalLink, Forward, MessageCircle, Reply, UserMinus } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { usePresence, useUser } from "../../app/hooks";
import { api, fill } from "../../core/auth";
import { ctx, useChatBots, useChatPolls } from "../../core/ctx";
import { NavLink } from "../../app/nav-link";
import { KitAvatar, KitConfirm, KitNotice, KitOverlay, KitQuiet, KitRow, KitRowGroup, useKitMenu, copyText, type KitBadge, type KitMenuItem } from "../kit";
import { kitToast } from "../kit/feedback";
import { TargetChat } from "./connect/ConnectLive";
import { keepWords, pollNote } from "./Mentions";
import { AgentFaceView } from "./AgentFace";
import { useRailQuota } from "./RailQuota";
import { botOnline, onlineBadge, onlineNote } from "./rail-model";
import { useReachPoll } from "./rail-online";
import { AgentWorkBar, AgentWorkSub, agentWorkBadge, useThreadCards, workOf } from "./AgentWork";

// 右栏 Agent 行菜单的两个动词 (#773)
const RAIL_TALK = "和它对话";
const RAIL_END = "移出群";
const RAIL_END_VERB = "移出";
// 等它来取时隔多久再问一次, 最多问几次 (#661); 只在消息还在屏上时问
const POLL_MS = 4000;
const POLL_MAX = 8;
const ICON: Record<MentionDelivery["state"], ReactNode> = {
  delivered: <CircleCheck className="size-3 text-sem-success" />,
  waiting: <Clock className="size-3 text-muted-foreground" />,
  forwarded: <Forward className="size-3 text-muted-foreground" />,
  replied: <Reply className="size-3 text-sem-success" />,
  failed: <CircleAlert className="size-3 text-sem-danger" />,
};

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
          if (r.items.some(mentionPending) && ++n < POLL_MAX) timer = setTimeout(ask, POLL_MS);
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

/** 消息上 @ 了哪些外接 Agent (ctx:<id>) 与定时巡群 (agent:<keyId>, #752), 自己发的才查投递状态。 */
export const agentMentions = (mentions: readonly string[] | undefined): string[] => (mentions ?? []).filter((m) => m.startsWith(CTX_MENTION_PREFIX) || m.startsWith(MENTION_AGENT_PREFIX));

/** 切点 ui.chat.mention.status (#661): 自己发的 @ 消息下面, 每个 @ 的 Agent 一行 "@名字 · 已送达 / 等它来取 / 送达失败: 原因", 贴气泡右对齐, 过长在气泡宽度内换行 (原因整句不截); 点开临时对话, 顶上回显这条消息 (text)。 */
export function MentionDeliveryLine({ channel, seq, text }: { channel: string; seq: number; text: string }) {
  const items = useMentionDeliveries(channel, seq, true);
  const bots = useChatBots(channel);
  const polls = useChatPolls(channel);
  const [open, setOpen] = useState<MentionDelivery | null>(null);
  if (!items?.length) return null;
  const bot = open ? bots?.find((b) => b.id === open.id) : undefined;
  // 定时巡群 (agent:<keyId>) 的名单不给 keyId, 按名字认 (同 pollListening)
  const poll = open?.id.startsWith(MENTION_AGENT_PREFIX) ? polls?.find((p) => p.name === open.name) : undefined;
  return (
    <div className="mt-1 flex flex-col items-end gap-0.5" data-mention-delivery="">
      {items.map((d) => (
        <Button key={d.id} type="button" size="xs" variant="ghost" className="h-auto max-w-full gap-1 rounded-md bg-muted/50 px-2 py-0.5 text-[11px] font-normal text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => setOpen(d)} data-mention-state={d.state} title={mentionStatusLine(d)}>
          {ICON[d.state]}
          <span className="max-w-80 whitespace-normal text-right">
            @{d.name} · <span className={d.state === "failed" ? "text-sem-danger" : ""}>{mentionStatusLine(d)}</span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-foreground/70" aria-hidden />
        </Button>
      ))}
      {open && <AgentChat channel={channel} bot={bot} poll={poll} name={open.name} status={open} quote={text} onClose={() => setOpen(null)} />}
    </div>
  );
}

/**
 * 切点 ui.chat.agent.chat (#661, 对标企业微信 / QQ 点群里的机器人): 临时窗口, 顶上是投递状态 (从 @ 进来时), 接了网关账号且是我接入的就地嵌和它的直接对话,
 * 另给 "打开完整对话" 在新标签页开云 Agent 页; 别人接入的或没有单独对话的写一句在哪里和它说话 (协议 agentChatNote, 送达失败时不写); quote 是被点的那条群消息, 回显在状态下面 (协议 mentionEcho, 同安卓)。
 * poll 是定时巡群 (#754): 接了网关账号的写 @ 转进了它哪个任务对话 (协议 pollChatNote); 任务对话在群主的网关账号里, 成员打不开, 不给跳转。
 */
export function AgentChat({ channel, bot, poll, name, status, quote, onClose }: { channel: string; bot?: CtxChatBot; poll?: CtxPollAgent; name?: string; status?: MentionDelivery; quote?: string; onClose: () => void }) {
  const me = useUser();
  const target = bot?.target && bot.issuer.id === me?.id ? bot.target : undefined;
  const title = bot?.name ?? name ?? "";
  // 嵌的对话里 Agent 用网关账号自己的名字, 次行写明是哪个账号, 免得以为是另一个 Agent
  const [account, setAccount] = useState<string | null>(null);
  // 完整对话是另一个页面: 新标签页打开, 群聊与这个窗口都留着 (#856)
  const full = target ? navHref({ to: "plugin", plugin: CLOUD_AGENT_PLUGIN, path: connectTargetPath(target) }) : "";
  const failed = status?.state === "failed";
  const note = poll?.taskTitle && !failed ? pollChatNote(poll.taskTitle, status?.state === "delivered" || status?.state === "replied") : agentChatNote(bot, failed);
  return (
    <KitOverlay
      open
      onClose={onClose}
      title={title}
      description={bot ? `${kindTitle(bot.kind)} · ${ctxBotTag(bot)} · ${bot.issuer.name} 接入${account && account !== title ? ` · 网关账号 ${account}` : ""}` : poll ? pollNote(!!poll.taskTitle) : undefined}
      size="lg"
      focusBody
      bodyClass={target ? "h-[70vh] min-h-0 flex-1 gap-3" : "gap-3"}
      testId="agent-chat"
      footer={
        full && (
          <Button asChild variant="ghost" size="sm">
            <NavLink href={full} newTab data-agent-chat-open="">
              <ExternalLink />
              打开完整对话
            </NavLink>
          </Button>
        )
      }
    >
      {status && (
        <KitNotice tone={status.state === "failed" ? "danger" : status.state === "delivered" || status.state === "replied" ? "success" : "muted"} icon={ICON[status.state]} title={quote === undefined ? undefined : MENTION_STATE_LABEL[status.state]}>
          {quote === undefined ? (
            mentionStatusLine(status)
          ) : (
            <>
              {status.state !== "delivered" && status.reason && <span className="block">{status.reason}</span>}
              <span className="block">{mentionEcho(quote)}</span>
            </>
          )}
        </KitNotice>
      )}
      {target ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border/60" data-agent-chat-conv="">
          <TargetChat target={target} onAccount={(a) => setAccount(a?.name || null)} />
        </div>
      ) : (
        note && <KitQuiet icon={<MessageCircle />}>{note}</KitQuiet>
      )}
    </KitOverlay>
  );
}

/**
 * 切点 ui.chat.rail.agents (#661, 对标企业微信 / QQ 群成员栏里的机器人): 右栏成员段最前面列本群全部 Agent (定时巡群 + 外接令牌, 与 @ 候选同一批),
 * 头像, 显示名, 工作中 / 在线 · 待命 / 离线带原因 (协议 ctxOnlineOf, 出错与超时的桥接 Agent 不算工作中 #681, 桥接 Agent 按网关连通 #861), 模式标 只读 / 桥接 / 读写 (#672), 定时巡群标 即时收 @ / 定时收 @ (#754, 同候选备注), 我接入但还没接入成功的标 "未接入" (协议 ctxBotTag); 点一行弹出临时对话 (AgentChat)。
 */
/** 右栏 群里的 Agent (#773): 一行两行字 (名字 + 种类 · 接入人 · 可 @), 标签只留状态, 额度只留最紧的一项; 默认列 RAIL_AGENTS 个, 多的进 全部; 行右键与悬停 ⋯ 是同一份菜单, 我接入的多 移出群 (最后, 红字, 二次确认, 吊销令牌); 菜单是切点 ui.chat.rail.agent.menu 的 core。 */
export function RailAgents({ channel, limit }: { channel: string; limit?: number }) {
  const bots = useChatBots(channel) ?? [];
  const polls = useChatPolls(channel) ?? [];
  const pres = usePresence(channel);
  const me = useUser()?.id;
  const menu = useKitMenu();
  const [open, setOpen] = useState<{ bot?: CtxChatBot; poll?: CtxPollAgent; name: string } | null>(null);
  const [ending, setEnding] = useState<CtxChatBot | null>(null);
  const quota = useRailQuota(bots, pres);
  useReachPoll(channel, bots);
  const cards = useThreadCards(channel);
  if (!bots.length && !polls.length) return null;
  const busy = new Set(pres.typing.filter((p) => ctxWorkOf(p, Date.now()).state === "working").map((p) => p.id));
  const now = Date.now();
  // 在线判定 (#861): 协议 ctxOnlineOf, 桥接 Agent 另看网关连通 reach; 离线的原因接在次行
  const online = (b: CtxChatBot) => botOnline(b, pres, now);
  const end = (b: CtxChatBot) => ctx.dropBot(channel, b.id.slice(CTX_MENTION_PREFIX.length)).catch((e: unknown) => void kitToast.error(e instanceof Error ? e.message : String(e)));
  const items = (name: string, talk: () => void, b?: CtxChatBot): KitMenuItem[] => [
    { label: RAIL_TALK, icon: MessageCircle, onSelect: talk },
    { label: "复制名字", icon: Copy, onSelect: () => void copyText(name, "名字") },
    ...(b && b.issuer.id === me ? (["sep", { label: RAIL_END, icon: UserMinus, danger: true, onSelect: () => setEnding(b) }] as KitMenuItem[]) : []),
  ];
  const more = (list: KitMenuItem[]) => (
    <Button size="icon-xs" variant="ghost" aria-label="更多" className="text-muted-foreground" onClick={menu.openFrom(list)} data-rail-agent-more="">
      <Ellipsis />
    </Button>
  );
  const rows = [
    ...polls.map((p) => {
      const talk = () => setOpen({ poll: p, name: p.name });
      const list = items(p.name, talk);
      return (
        <KitRow
          key={p.sourceId}
          size="sm"
          lines={1}
          title={p.name}
          sub={keepWords(`群主接入 · ${kindTitle("cloud-poll")} · ${pollAtNote(!!p.taskTitle)}`)}
          media={<AgentFaceView face={p.face} name={p.name} size="sm" seed={p.sourceId} />}
          badges={[onlineBadge(ctxOnlineOf({ listening: pollListening(p, pres.listening) }, now))]}
          onOpen={talk}
          onMenu={menu.open(list)}
          actions={more(list)}
          reveal="swap"
          attrs={{ "data-rail-agent": "poll", "data-point": POINT_RAIL_AGENT_MENU }}
          arrow={false}
        />
      );
    }),
    ...[...bots]
      .sort((a, b) => Number(b.joined) - Number(a.joined))
      .map((b) => {
        const talk = () => setOpen({ bot: b, name: b.name });
        const list = items(b.name, talk, b);
        const q = quota(b);
        // 在做的活 (#779, 切点 ui.chat.agent.work): 次行换成 #N · 第 n/m 步, 下面细进度条, 行尾一个标签说状态
        const w = b.joined ? workOf(b, b.id, cards) : null;
        const wb = w ? agentWorkBadge(w, busy.has(b.id) || online(b).state !== "offline") : null;
        return (
          <KitRow
            key={b.id}
            size="sm"
            lines={1}
            title={b.name}
            sub={w ? <AgentWorkSub w={w} /> : keepWords([`${b.issuer.id === me ? "我" : b.issuer.name} 接入${b.joined ? ` · ${ctxBotTag(b)}` : ""} · ${kindTitle(b.kind)}`, b.joined ? onlineNote(online(b)) : ""].filter(Boolean).join(" · "))}
            facts={q?.slice(0, 1)}
            below={w ? <AgentWorkBar w={w} /> : undefined}
            media={<AgentFaceView face={b.face} name={b.name} size="sm" seed={b.id} />}
            badges={b.joined ? [wb ?? onlineBadge(online(b))] : [{ text: AGENT_NOT_JOINED }]}
            onOpen={talk}
            onMenu={menu.open(list)}
            actions={more(list)}
            reveal="swap"
            attrs={{ "data-rail-agent": b.joined ? (b.mode ?? (ctxBotMentionable(b) ? "joined" : "readonly")) : "pending", "data-point": POINT_RAIL_AGENT_MENU }}
            arrow={false}
          />
        );
      }),
  ];
  return (
    <>
      <KitRowGroup empty={false}>{limit ? rows.slice(0, limit) : rows}</KitRowGroup>
      {menu.node}
      {ending && (
        <KitConfirm
          open
          onOpenChange={(v) => !v && setEnding(null)}
          title={`${RAIL_END_VERB} ${ending.name}?`}
          description="会吊销它的令牌: 它马上读不到这个群, 也发不了消息; 要用得重新接入"
          action={RAIL_END_VERB}
          danger
          onConfirm={() => end(ending)}
        />
      )}
      {open && <AgentChat channel={channel} bot={open.bot} poll={open.poll} name={open.name} onClose={() => setOpen(null)} />}
    </>
  );
}
