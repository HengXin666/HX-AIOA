import { PATH_CTX_GRANT_RELINK, PATH_CTX_GRANT_RESEND, RELINK_ACTION, RESEND_ACTION, RESEND_PAUSED, type CtxGrantRelinked, ctxSourceId, TURN_CONV_STALE, TURN_CONV_TITLE, type MsgCardConv, MENTION_AGENT_PREFIX, MENTION_STATUS_FRAME, type MentionStatusFrame, pollChatNote, agentChatNote, mentionEcho, MENTION_STATE_LABEL, CLOUD_AGENT_PLUGIN, CTX_MENTION_PREFIX, ctxBotTag, PATH_CHAT_MENTION_STATUSES, MENTION_STATUS_SEQS_Q, type MentionDeliveriesAt, connectTargetPath, navHref, kindTitle, mentionStatusLine, type CtxChatBot, type CtxPollAgent, type MentionDelivery, mentionName } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Braces, ChevronRight, RefreshCw, Send, CircleAlert, CircleCheck, CirclePause, Clock, ExternalLink, Forward, LocateFixed, MessageCircle, Reply } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useUser } from "../../app/hooks";
import { api, fill } from "../../core/auth";
import { useChatBots, useChatPolls } from "../../core/ctx";
import { useDispatchPaused } from "../../core/dispatch-pause";
import { NavLink } from "../../app/nav-link";
import { link } from "../../app/router";
import { chats } from "../../core/chats";
import { onPush } from "../../core/push-sync";
import { mentionStore } from "../../core/mention-deliveries";
import { revealOnSame } from "./reveal";
import { KitLoading, KitNotice, KitOverlay, KitQuiet, kitToast } from "../kit";
import { TargetChat } from "./connect/ConnectLive";
import { pollNote } from "./Mentions";
import { RawLog } from "../cloudagent/RawLog";

const ICON: Record<MentionDelivery["state"], ReactNode> = {
  delivered: <CircleCheck className="size-3 text-sem-success" />,
  waiting: <Clock className="size-3 text-muted-foreground" />,
  forwarded: <Forward className="size-3 text-muted-foreground" />,
  replied: <Reply className="size-3 text-sem-success" />,
  failed: <CircleAlert className="size-3 text-sem-danger" />,
  paused: <CirclePause className="size-3 text-sem-danger" />, // 急停拦下 (#2577)
};

// 全局一份 (#1578): 同一页的各条并成一批问, 问过的留着; 帧与重连只接一次
let store: ReturnType<typeof mentionStore> | null = null;
function deliveries() {
  if (store) return store;
  const s = mentionStore((channel, seqs) => api<MentionDeliveriesAt>(`${fill(PATH_CHAT_MENTION_STATUSES, channel)}?${MENTION_STATUS_SEQS_Q}=${seqs.join(",")}`));
  onPush((f) => (f.t === MENTION_STATUS_FRAME && s.frame(f as MentionStatusFrame), false), () => s.reconnect());
  return (store = s);
}

/** 这条消息里 @ 到的外接 Agent 各自的投递状态 (切点 agent.mention.status): 露面时从缓存取, 没有才并进一批问, 之后跟服务端推的 mention_status 帧 (#1169), 不再定时问。 */
export function useMentionDeliveries(channel: string, seq: number, on: boolean): MentionDelivery[] | null {
  const [items, setItems] = useState<MentionDelivery[] | null>(null);
  useEffect(() => {
    if (!on) return;
    return deliveries().watch(channel, seq, setItems);
  }, [channel, seq, on]);
  return items;
}

/** 消息上 @ 了哪些外接 Agent (ctx:<id>) 与定时巡群 (agent:<keyId>, #752), 自己发的才查投递状态。 */
export const agentMentions = (mentions: readonly string[] | undefined): string[] => (mentions ?? []).filter((m) => m.startsWith(CTX_MENTION_PREFIX) || m.startsWith(MENTION_AGENT_PREFIX));

/** 重接 (#2415): 接入失效且自动重接没成的那一行, 点了服务端重接并重投这条 @; 新状态随 mention_status 帧回来, 这里只管转圈与没成的原话。 */
export function RelinkButton({ channel, seq, d }: { channel: string; seq: number; d: MentionDelivery }) {
  const [busy, setBusy] = useState(false);
  const run = () => {
    setBusy(true);
    void api<CtxGrantRelinked>(fill(PATH_CTX_GRANT_RELINK, d.id.slice(CTX_MENTION_PREFIX.length)), { method: "POST", body: JSON.stringify({ channel, seq }) })
      .then((r) => (r.ok ? kitToast.success(`${mentionName(d)} 已重接, 这条已重新发给它`) : kitToast.error(r.reason ?? "")))
      .catch((e: Error) => kitToast.error(e.message))
      .finally(() => setBusy(false));
  };
  return (
    <Button type="button" size="xs" variant="outline" className="h-auto gap-1 px-2 py-0.5 text-[11px]" disabled={busy} onClick={run} data-mention-relink="">
      <RefreshCw className={busy ? "size-3 animate-spin" : "size-3"} />
      {RELINK_ACTION}
    </Button>
  );
}

/** 重发 (#2605): 急停或预算拦下的那一行 (retry=resend), 点了服务端重走转发 (再过门); 急停还开着时灰着, 悬停提示先关掉暂停; 新状态随 mention_status 帧回来。 */
export function ResendButton({ channel, seq, d }: { channel: string; seq: number; d: MentionDelivery }) {
  const paused = useDispatchPaused();
  const [busy, setBusy] = useState(false);
  const run = () => {
    setBusy(true);
    void api<CtxGrantRelinked>(fill(PATH_CTX_GRANT_RESEND, d.id.slice(CTX_MENTION_PREFIX.length)), { method: "POST", body: JSON.stringify({ channel, seq }) })
      .then((r) => (r.ok ? kitToast.success(`这条已重新发给 ${mentionName(d)}`) : kitToast.error(r.reason ?? "")))
      .catch((e: Error) => kitToast.error(e.message))
      .finally(() => setBusy(false));
  };
  return (
    <Button type="button" size="xs" variant="outline" className="h-auto gap-1 px-2 py-0.5 text-[11px]" disabled={busy || paused} title={paused ? RESEND_PAUSED : undefined} onClick={run} data-mention-resend={paused ? "paused" : ""}>
      <Send className={busy ? "size-3 animate-pulse" : "size-3"} />
      {RESEND_ACTION}
    </Button>
  );
}

/** 切点 ui.chat.mention.status (#661): 自己发的 @ 消息下面, 每个 @ 的 Agent 一行 "@名字 · 已送达 / 等它来取 / 送达失败: 原因", 贴气泡右对齐, 过长在气泡宽度内换行 (原因整句不截); 点开临时对话, 顶上回显这条消息 (text); 接入失效的另给 "重接" 按钮 (#2415), 急停拦下的给 "重发" (#2605)。 */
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
        <div key={d.id} className="flex max-w-full items-center justify-end gap-1">
        <Button type="button" size="xs" variant="ghost" className="h-auto max-w-full gap-1 rounded-md bg-muted/50 px-2 py-0.5 text-[11px] font-normal text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => setOpen(d)} data-mention-state={d.state} title={mentionStatusLine(d)}>
          {ICON[d.state]}
          <span className="max-w-80 whitespace-normal text-right">
            @{mentionName(d)} · <span className={d.state === "failed" || d.state === "paused" ? "text-sem-danger" : ""}>{mentionStatusLine(d)}</span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-foreground/70" aria-hidden />
        </Button>
        {d.state === "failed" && d.retry === "relink" && <RelinkButton channel={channel} seq={seq} d={d} />}
        {d.retry === "resend" && <ResendButton channel={channel} seq={seq} d={d} />}
        </div>
      ))}
      {open && <AgentChat channel={channel} bot={bot} poll={poll} name={mentionName(open)} status={open} quote={text} onClose={() => setOpen(null)} />}
    </div>
  );
}

/**
 * 切点 ui.chat.agent.chat (#661, 对标企业微信 / QQ 点群里的机器人): 临时窗口, 顶上是投递状态 (从 @ 进来时), 接了网关账号且是我接入的就地嵌和它的直接对话,
 * 另给 "打开完整对话" 在新标签页开云 Agent 页; 别人接入的或没有单独对话的写一句在哪里和它说话 (协议 agentChatNote, 送达失败时不写); quote 是被点的那条群消息, 回显在状态下面 (协议 mentionEcho, 同安卓)。
 * poll 是定时巡群 (#754): 接了网关账号的写 @ 转进了它哪个任务对话 (协议 pollChatNote); 任务对话在群主的网关账号里, 成员打不开, 不给跳转。
 */
// 它在群里最新的一条 (已加载的记录里), 给 "在群里查看"
const lastFrom = (channel: string, id: string | undefined): number | undefined => (id ? [...(chats.thread(channel)?.items ?? [])].reverse().find((m) => m.source.id === id && !m.deleted)?.seq : undefined);

export function AgentChat({ channel, bot, poll, name, status, quote, at, conv, turnAt, onClose }: { channel: string; bot?: CtxChatBot; poll?: CtxPollAgent; name?: string; status?: MentionDelivery; quote?: string; at?: number; conv?: MsgCardConv; turnAt?: number; onClose: () => void }) {
  const me = useUser();
  const mine = bot?.target && bot.issuer.id === me?.id ? bot.target : undefined;
  // conv (#2120 一): 从回合卡 看对话 进来, 嵌这一回合送进的那段, 不是目标现在指的; 换过号的顶上一行提示
  const target = mine && conv ? { gateway: conv.gateway, agentId: mine.agentId, accountId: conv.accountId, ...(conv.projectId ? { projectId: conv.projectId } : {}) } : mine;
  const stale = !!mine && !!conv && (mine.gateway !== conv.gateway || mine.accountId !== conv.accountId || (!!mine.projectId && !!conv.projectId && mine.projectId !== conv.projectId));
  const title = bot?.name ?? name ?? "";
  // 嵌的对话里 Agent 用网关账号自己的名字, 次行写明是哪个账号, 免得以为是另一个 Agent
  const [account, setAccount] = useState<string | null>(null);
  // 完整对话是另一个页面: 新标签页打开, 群聊与这个窗口都留着 (#856)
  const full = target ? navHref({ to: "plugin", plugin: CLOUD_AGENT_PLUGIN, path: connectTargetPath(target) }) : "";
  const failed = status?.state === "failed";
  const note = poll?.taskTitle && !failed ? pollChatNote(poll.taskTitle, status?.state === "delivered" || status?.state === "replied") : agentChatNote(bot, failed);
  // 在群里查看 (#861, 侧栏议题树与右栏同一个去处): 进群定位到 at (议题树给它在这个议题的进度卡), 不给就是它在群里最新的一条, 收在桥接线程里的先展开
  const seq = at ?? lastFrom(channel, bot?.id);
  // 原始记录 (#2120 三): 嵌的是哪段会话知道时 (看对话带了会话, 或接入目标指定了会话), 底部一排同云 Agent 页对话头的 {}
  const rawAt = target?.projectId && target.accountId ? { gateway: target.gateway, accountId: target.accountId, projectId: target.projectId } : null;
  const [raw, setRaw] = useState(false);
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
        (full || seq !== undefined || rawAt) && (
          <>
            {rawAt && (
              <Button variant="ghost" size="sm" onClick={() => setRaw(true)} data-agent-chat-raw="">
                <Braces />
                原始记录
              </Button>
            )}
            {seq !== undefined && (
              <Button asChild variant="ghost" size="sm">
                <NavLink href={link("chat", channel, String(seq))} onClick={onClose} onNav={() => revealOnSame(link("chat", channel, String(seq)), { channel }, seq)} data-agent-chat-locate="">
                  <LocateFixed />
                  在群里查看
                </NavLink>
              </Button>
            )}
            {full && (
              <Button asChild variant="ghost" size="sm">
                <NavLink href={full} newTab data-agent-chat-open="">
                  <ExternalLink />
                  打开完整对话
                </NavLink>
              </Button>
            )}
          </>
        )
      }
    >
      {status && (
        <KitNotice tone={status.state === "failed" || status.state === "paused" ? "danger" : status.state === "delivered" || status.state === "replied" ? "success" : "muted"} icon={ICON[status.state]} title={quote === undefined ? undefined : MENTION_STATE_LABEL[status.state]}>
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
      {stale && (
        <KitNotice tone="muted" icon={<Clock className="size-3" />}>
          {TURN_CONV_STALE}
        </KitNotice>
      )}
      {target ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border/60" data-agent-chat-conv="">
          <TargetChat target={target} focusAt={conv ? turnAt : undefined} onAccount={(a) => setAccount(a?.name || null)} />
        </div>
      ) : (
        note && <KitQuiet icon={<MessageCircle />}>{note}</KitQuiet>
      )}
      {rawAt && <RawLog open={raw} target={rawAt} onClose={() => setRaw(false)} />}
    </KitOverlay>
  );
}

/** 切点 ui.chat.turn.open-conv (#2120 一): 回合卡 看对话; 我接入的嵌卡上盖的那段对话并定位到这一回合送进的那句 (turnAt = 开卡时刻, 换号前的顶上提示), 别人接入的只一句在哪和它说话, 读不到账号由嵌窗给重试。 */
export function TurnConvChat({ channel, conv, at, turnAt, onClose }: { channel: string; conv: MsgCardConv; at?: number; turnAt?: number; onClose: () => void }) {
  const bots = useChatBots(channel);
  if (bots === undefined)
    return (
      <KitOverlay open onClose={onClose} title={TURN_CONV_TITLE} size="lg" testId="agent-chat">
        <KitLoading rows={4} />
      </KitOverlay>
    );
  return <AgentChat channel={channel} bot={bots.find((b) => b.id === ctxSourceId(conv.grant))} name={TURN_CONV_TITLE} at={at} conv={conv} turnAt={turnAt} onClose={onClose} />;
}
