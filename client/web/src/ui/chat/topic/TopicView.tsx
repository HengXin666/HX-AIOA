import { CTX_SOURCE_TYPE, convsInCard, TOPIC_TEXT_MAX, TOPIC_TITLE_MAX, type CtxChatBot, type Topic, type TopicAgentRelease, type TopicPatch } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Textarea } from "@hx/ui/ui/textarea";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Fragment, lazy, Suspense, useEffect, useMemo, useState } from "react";
import { useChats, useFaces, useLiveTurns, usePresence, useUser } from "../../../app/hooks";
import { liveTurns } from "../../../core/live-turns";
import { liveMerge } from "../../../core/live-turns-model";
import { NavLink } from "../../../app/nav-link";
import { link } from "../../../app/router";
import { chats, titleOf, type Message } from "../../../core/chats";
import { faces } from "../../../core/faces";
import { topics, useTopics } from "../../../core/topics";
import { useChatBots } from "../../../core/ctx";
import { Composer } from "../../Composer";
import { LIVE_ACT, MessageItem, PendingItem, type MessageActions } from "../../MessageItem";
import { useRevealFocus } from "../reveal";
import { threadConvs } from "../BridgeConv";
import { ChatAgentRail, ChatScroll, startsRun, useChatScroll, type RowAction } from "../../chat-view";
import { AgentIcon, KitConfirm, KitError, KitInlineEdit, KitLoading, KitQuiet, kitToast, TopicDoneIcon } from "../../kit";
import { CHAT_COLUMN } from "../../chat-view/model";
import { enterTopic } from "../../chat-view/ChatScroll";
import { agentTag, CONNECT_AGENT } from "../agent-kinds";
import { AgentConnect } from "../connect/AgentConnect";
import { isGroupChat } from "../info/model";
import { useInfoWho } from "../info/who";
import { railRows, useAgentTalk } from "../agent-rail";
import { cardsOf } from "../AgentWork";
import type { ForwardMode } from "../ForwardDialog";
import { canFavorite, deleteKind } from "../msg-perms";
import { DeleteConfirm, SelectBar } from "../SelectBar";
import { CloseAgents, releasable, releaseAll } from "./CloseAgents";
import { TOPIC_ICON, TOPIC_POINT, TopicPill, topicPeople, useTopicPinOpen } from "./parts";
import { useChatInfoLook } from "../ui25810/look";
import { AgentStatusBar, failsOf } from "../ui25810/AgentStatusBar";
import { ThreadFoldDialog, ThreadFoldLine, useThreadFold } from "./ThreadFold";
import { PinnedCard, PinnedLine, PinnedSummary } from "./TopicPin";
const ForwardDialog = lazy(() => import("../ForwardDialog"));
const isCard = (m: Message): boolean => m.kind === "event" && (Boolean((m.data?.card as { face?: unknown } | undefined)?.face) || Boolean(m.data?.topic));

/**
 * 切点 ui.chat.topic.view 的 core (#832, 样图第 3 帧): 议题内页 #/chat/<群>/topic/<id>。
 * 页头 群 > 议题 + 状态, 回群聊, 结议题; 顶上钉着议题卡 (目标, 现在, 来龙去脉, 引用, 关联, 参与者; 点任一项就地改, 改卡留痕可回退);
 * 中间是议题里的消息, 输入框标 "发到议题", 上方是议题里工作中的 Agent; focus 是 #/chat/<群>/topic/<id>/<seq> 要定位的那条 (#2118, 切点 ui.chat.message.reveal)。
 */
export function TopicView({ channel, id, focus }: { channel: string; id: number; focus?: number }) {
  useChats();
  useTopics();
  useFaces();
  const me = useUser();
  const meta = chats.meta(channel);
  const d = topics.detail(id);
  const t = d?.topic ?? topics.find(id);
  const [err, setErr] = useState<string | null>(null);
  const load = () => {
    setErr(null);
    void topics.open(channel, id).catch((e: Error) => setErr(e.message));
    void topics.edits(channel, id).catch(() => undefined);
    // 引用写 "#seq 谁: 哪句", 直接打开议题时群流可能还没取
    if (!chats.thread(channel)) void chats.loadThread(channel).catch(() => undefined);
    // 进行中的回合卡在插件后端时不在消息里 (#22166)
    void liveTurns.load(channel);
  };
  useEffect(() => {
    load();
    topics.view(id);
    enterTopic(channel);
    return () => topics.view(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel, id]);

  // 这个议题里进行中的回合卡 (#22166): 首段插进 ev 的那一行原地换成临时卡此刻的样子, 还没有那一行的画在最后; 那一行落定或撤回了以它为准
  const liveList = useLiveTurns(channel);
  const raw = d?.messages;
  const merged = useMemo(() => liveMerge(liveList, raw ?? [], id), [liveList, raw, id]);
  const msgs = merged.items;
  const live = merged.tail;
  const pending = chats.outbox.of(channel).filter((p) => p.topic === id);
  const first = msgs[0]?.seq;
  const { box, onScroll, stick } = useChatScroll(msgs.length + pending.length + live.length, () => (d?.more && first ? topics.open(channel, id, first) : undefined));
  useRevealFocus({ channel, topic: id }, focus, Boolean(d), stick);
  const [reply, setReply] = useState<Message | null>(null);
  const [selected, setSelected] = useState<Set<number> | null>(null);
  const [fwd, setFwd] = useState<{ items: Message[]; mode: ForwardMode } | null>(null);
  const [removing, setRemoving] = useState<Message | null>(null);
  const [closing, setClosing] = useState(false);
  // 接入 Agent (#844): 输入框 + 里, 与群聊页同一处; 接入窗口预选 本议题, 不给定时巡群 (它按群巡)
  const [connect, setConnect] = useState(false);
  const who = useInfoWho(channel);
  const extras: RowAction[] = who && isGroupChat(who) ? [{ id: "agent", label: CONNECT_AGENT, icon: <AgentIcon />, run: () => setConnect(true) }] : [];
  const act = useMemo<MessageActions>(
    () => ({
      onReply: (m) => setReply(m),
      onForward: (m) => setFwd({ items: [m], mode: "each" }),
      onSelect: (m) =>
        setSelected((old) => {
          const next = new Set(old ?? []);
          if (next.has(m.seq)) next.delete(m.seq);
          else next.add(m.seq);
          return next;
        }),
      onDelete: (m) => setRemoving(m),
    }),
    [],
  );

  const pinOpen = useTopicPinOpen();
  const pres = usePresence(channel);
  const bots = useChatBots(channel);
  // 只 @ 一个 Agent 的那条收进它的回合卡卡顶 (#28146), 插进回合卡的补充只在卡里 (#29821); 切点 ui.chat.message.fold-into-card, 同群流: 不再单画
  const convs = useMemo(() => threadConvs(msgs, me?.id, bots), [msgs, me?.id, bots]);
  // 协作线程只留在线程里 (#2595, 切点 ui.topic.thread.fold): 线程步骤与接着线程回的回合卡收成每线程一行, 点开线程弹层
  const { shown, folds } = useThreadFold(useMemo(() => ((inCard) => msgs.filter((m) => !inCard.has(m.seq)))(convsInCard(convs)), [msgs, convs]));
  const [threadOpen, setThreadOpen] = useState<string | null>(null);
  const bySeq = useMemo(() => new Map(msgs.map((m) => [m.seq, m])), [msgs]);
  const myId = me ? `user:${me.id}` : "";
  const people = t ? topicPeople(t, []) : [];
  // 只列议题里的 Agent (参与者) 在做什么; 议题外的活在群聊页
  const typing = pres.typing.filter((x) => x.id !== myId && people.some((p) => p.id === x.id));
  // 与群聊页同一个控件 (#1064): 行带进度卡与此刻进度, 点一行开和它的窗口; 只列议题里的 (参与者)
  const [withTalk, talkDialog] = useAgentTalk();
  const topicBots = bots?.filter((b) => people.some((p) => p.id === b.id));
  const rail = withTalk(railRows(channel, typing, topicBots, cardsOf([...(chats.thread(channel)?.items ?? []), ...msgs])));
  const listening = pres.listening.map((l) => l.name);
  const owner = me?.role === "owner";
  const role = meta?.role;
  const picked = msgs.filter((m) => selected?.has(m.seq) && !m.deleted);

  const save = (p: TopicPatch) => topics.patch(channel, id, p);
  const close = async (conclusion: string) => {
    await topics.close(channel, id, conclusion);
    kitToast.success("议题已结, 结论发回群里");
  };
  const back = link("chat", channel);
  const open = t?.status === "open";
  // #25810 群聊信息版式: now 是改前画法 (dev 对照基线), 其余换新画法 (收起行整句 + 胶囊, 关联胶囊, 参与整行, 出错胶囊, 页头不重复回群聊)
  const look = useChatInfoLook();
  const fails = look === "now" ? [] : failsOf(typing, bots);

  return (
    <div className="flex h-full min-h-0 flex-col" data-point={TOPIC_POINT.view} data-topic-view={id}>
      <header className="flex items-center gap-2 border-b border-border px-3 py-2">
        <nav className="flex min-w-0 flex-1 items-center gap-1.5 text-base" aria-label="位置">
          <Button size="sm" variant="ghost" className="min-w-0 shrink px-1.5 text-muted-foreground" asChild>
            <NavLink href={back}>
              <span className="truncate">{meta ? titleOf(meta) : channel}</span>
            </NavLink>
          </Button>
          <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          {t ? (
            <span className="min-w-0 font-semibold">
              <KitInlineEdit label="议题标题" value={t.title} maxLength={TOPIC_TITLE_MAX} onSave={(v) => save({ title: v })} optimistic className="truncate" />
            </span>
          ) : (
            <span className="font-semibold">议题</span>
          )}
          {t && <TopicPill status={t.status} />}
        </nav>
        {look === "now" && (
          <Button size="sm" variant="ghost" asChild data-topic-back="">
            <NavLink href={back}>
              <ChevronLeft />
              回群聊
            </NavLink>
          </Button>
        )}
        {open && (
          <Button size="sm" variant="secondary" className="text-success" onClick={() => setClosing(true)} data-topic-close="">
            <TopicDoneIcon />
            结议题
          </Button>
        )}
      </header>
      {err && !t ? (
        <div className="p-5">
          <KitError title="议题没取到" reason={err} onRetry={load} />
        </div>
      ) : !t ? (
        <div className="p-5">
          <KitLoading rows={4} />
        </div>
      ) : (
        <>
          <div className={`shrink-0 overflow-y-auto border-b border-border px-5 ${pinOpen ? "max-h-[45%] py-3" : "py-1.5"}`}>
            <div className={CHAT_COLUMN}>{pinOpen ? <PinnedCard topic={t} edits={d?.edits} people={people} channel={channel} save={save} look={look} /> : look === "now" ? <PinnedLine topic={t} people={people} /> : <PinnedSummary topic={t} people={people} />}</div>
          </div>
          <ChatScroll box={box} onScroll={onScroll} lead={!d && <KitLoading />}>
            {d && !msgs.length && !pending.length && (
              <KitQuiet icon={<TOPIC_ICON />} hint="@ Agent 就是派活, 它只读议题卡和议题里的消息">
                议题里还没有消息。
              </KitQuiet>
            )}
            {shown.map((m, i) => {
              const prev = shown[i - 1];
              const head = startsRun(prev && { sender: prev.source.id, ts: prev.ts, broken: prev.deleted !== undefined, card: isCard(prev) }, { sender: m.source.id, ts: m.ts, card: isCard(m) });
              const fold = folds.get(i);
              return (
                <Fragment key={m.id}>
                  {fold?.map((f) => <ThreadFoldLine key={`f${f.thread}`} text={f.text} thread={f.thread} onOpen={setThreadOpen} />)}
                  <MessageItem
                    m={m}
                    mine={Boolean(me && m.by === me.id)}
                    role={role}
                    owner={owner}
                    act={act}
                    selecting={selected !== null}
                    selected={Boolean(selected?.has(m.seq))}
                    head={head}
                    name={(m.source.type === CTX_SOURCE_TYPE && bots?.find((b) => b.id === m.source.id)?.name) || faces.name(m)}
                    tag={agentTag(m.source, meta?.agents, listening, bots)}
                    picks={[]}
                    ask={bySeq.get(convs.asks.get(m.seq) ?? 0)}
                  />
                </Fragment>
              );
            })}
            {folds.get(shown.length)?.map((f) => <ThreadFoldLine key={`f${f.thread}`} text={f.text} thread={f.thread} onOpen={setThreadOpen} />)}
            {live.map((m) => (
              <MessageItem key={m.id} m={m} mine={false} role={role} owner={owner} act={LIVE_ACT} selecting={false} selected={false} head name={(bots?.find((b) => b.id === m.source.id)?.name) || faces.name(m)} tag={agentTag(m.source, meta?.agents, listening, bots)} picks={[]} />
            ))}
            {pending.map((p) => (
              <PendingItem key={p.cid} p={p} onRetry={() => chats.outbox.retry(p.cid)} onDiscard={() => chats.outbox.discard(p.cid)} />
            ))}
          </ChatScroll>
          {look === "now" ? <ChatAgentRail items={rail} /> : <AgentStatusBar channel={channel} items={rail} fails={fails} bots={topicBots} people="" />}
          {selected ? (
            <SelectBar channel={channel} items={picked} can={{ favorite: canFavorite(), delete: deleteKind(role, owner) }} onForward={(mode) => setFwd({ items: picked, mode })} onDone={() => setSelected(null)} />
          ) : (
            <Composer
              key={`${channel}.${id}`}
              channel={channel}
              meta={meta}
              reply={reply}
              onClearReply={() => setReply(null)}
              topic={id}
              extras={extras}
              pasteImages
              scope={
                <Badge variant="secondary" className="text-info" data-topic-scope="">
                  发到议题
                </Badge>
              }
              placeholder={open ? "在议题里说话, @ Agent 就是派活" : "议题已结, 发言会照常进议题"}
            />
          )}
        </>
      )}
      {talkDialog}
      {threadOpen && <ThreadFoldDialog channel={channel} thread={threadOpen} msgs={msgs} onClose={() => setThreadOpen(null)} />}
      {t && connect && <AgentConnect channel={channel} topic={{ id, title: t.title }} onClose={() => setConnect(false)} canPoll={false} />}
      {t && closing && <CloseTopic topic={t} channel={channel} agents={releasable(bots, id, me?.id, owner)} onClose={() => setClosing(false)} onDone={close} />}
      {removing && <DeleteConfirm open channel={channel} items={[removing]} kind={deleteKind(role, owner)} onDone={() => setRemoving(null)} />}
      {fwd && (
        <Suspense fallback={null}>
          <ForwardDialog
            items={fwd.items}
            mode={fwd.mode}
            from={t?.title ?? channel}
            onClose={(done) => {
              setFwd(null);
              if (done) setSelected(null);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}

/** 结议题: 写一句结论 (发回群里成为结论卡), 议题标为已结; 议题里我能处理的 Agent 选一起删除或回到群里 (#881)。 */
function CloseTopic({ topic: t, channel, agents, onClose, onDone }: { topic: Topic; channel: string; agents: CtxChatBot[]; onClose: () => void; onDone: (conclusion: string) => Promise<void> }) {
  const [text, setText] = useState(t.card.conclusion ?? t.card.now ?? "");
  const [picks, setPicks] = useState<Record<string, TopicAgentRelease>>({});
  return (
    <KitConfirm
      open
      onOpenChange={(o) => !o && onClose()}
      title="结议题?"
      action="结议题"
      description={
        <span className="flex flex-col gap-2">
          <span>结论会作为一条新消息发回群里, 没跟进的人也看得到; 议题标为已结。</span>
          <Textarea autoFocus value={text} maxLength={TOPIC_TEXT_MAX} rows={4} placeholder="结论: 这件事最后怎么样了" aria-label="结论" onChange={(e) => setText(e.target.value)} data-topic-conclusion="" />
          <CloseAgents agents={agents} picks={picks} onPick={(bid, a) => setPicks((p) => ({ ...p, [bid]: a }))} />
        </span>
      }
      onConfirm={async () => {
        const c = text.trim();
        if (!c) throw new Error("写一句结论再结");
        await onDone(c);
        await releaseAll(channel, agents, picks);
        onClose();
      }}
    />
  );
}
