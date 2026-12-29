import { CTX_SOURCE_TYPE, convsInCard, TOPIC_TAG_MAX, TOPIC_TAG_PRESETS, TOPIC_TEXT_MAX, TOPIC_TITLE_MAX, topicTagOf, type CtxChatBot, type Topic, type TopicAgentRelease, type TopicEdit, type TopicPatch } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Textarea } from "@hx/ui/ui/textarea";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Undo2 } from "lucide-react";
import { Fragment, lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import { useChats, useFaces, useLiveTurns, usePresence, useUser } from "../../../app/hooks";
import { liveTurns } from "../../../core/live-turns";
import { liveMerge } from "../../../core/live-turns-model";
import { NavLink } from "../../../app/nav-link";
import { link } from "../../../app/router";
import { chats, textOf, titleOf, type Message } from "../../../core/chats";
import { faces } from "../../../core/faces";
import { editValueText, linkLabel, topicEditLine } from "../../../core/topic-model";
import { topics, useTopics } from "../../../core/topics";
import { useChatBots } from "../../../core/ctx";
import { Composer } from "../../Composer";
import { LIVE_ACT, MessageItem, PendingItem, type MessageActions } from "../../MessageItem";
import { useRevealFocus } from "../reveal";
import { threadConvs } from "../BridgeConv";
import { ChatAgentRail, ChatScroll, startsRun, useChatScroll, type RowAction } from "../../chat-view";
import { AgentIcon, KitBlock, KitConfirm, KitError, KitFold, KitInlineEdit, KitLoading, KitTopicTag, KitQuiet, KitRow, KitRowGroup, kitToast, TopicDoneIcon } from "../../kit";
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
import { setTopicPinOpen, TOPIC_ICON, TOPIC_POINT, TopicPill, topicPeople, topicWhen, useTopicPinOpen, WhoStack } from "./parts";
import { useChatInfoLook, type ChatInfoView } from "../ui25810/look";
import { topicDoneHead, TopicRefRow } from "../ui25810/TopicResult";
import { KitLinkRef } from "../ui25810/RefChip";
import { linkRefs, type RefState } from "../ui25810/refs";
import { AgentStatusBar, failsOf } from "../ui25810/AgentStatusBar";

const ForwardDialog = lazy(() => import("../ForwardDialog"));
const isCard = (m: Message): boolean => m.kind === "event" && (Boolean((m.data?.card as { face?: unknown } | undefined)?.face) || Boolean(m.data?.topic));
const UNSET = "未写";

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
  const shown = useMemo(() => ((inCard) => msgs.filter((m) => !inCard.has(m.seq)))(convsInCard(convs)), [msgs, convs]);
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
              return (
                <Fragment key={m.id}>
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

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="pt-0.5 text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm">{children}</dd>
    </>
  );
}

/** 收起时的议题卡 (#868): 一行现在 (没有写目标), 参与者, 消息数与最近更新, 点整行展开。 */
function PinnedLine({ topic: t, people }: { topic: Topic; people: ReturnType<typeof topicPeople> }) {
  const line = t.card.now ? `现在: ${t.card.now}` : `目标: ${t.card.goal}`;
  return (
    <Button variant="ghost" className="h-auto w-full justify-start gap-2 px-2 py-1.5 font-normal" onClick={() => setTopicPinOpen(true)} aria-label="展开议题卡" data-topic-pin-line={t.id}>
      <TOPIC_ICON />
      <span className="shrink-0 text-sm font-medium">议题卡</span>
      <span className="min-w-0 flex-1 truncate text-left text-sm text-muted-foreground">{line}</span>
      <WhoStack room={t.room} people={people} />
      <span className="ml-1 shrink-0 text-xs text-muted-foreground">
        {t.count} 条消息 · {topicWhen(t.last)}
      </span>
      <span className="flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground">
        展开
        <ChevronDown />
      </span>
    </Button>
  );
}

/** #25810 收起行新画法: 不写 "议题卡 / 现在: / 展开", 整句换行不截断; 已结写结论重点一句 (同群流 KitTopicResult), 下面跟 issue / PR 胶囊; 点句子展开。 */
function PinnedSummary({ topic: t, people }: { topic: Topic; people: ReturnType<typeof topicPeople> }) {
  const head = t.status !== "open" ? topicDoneHead(t) : null;
  const line = head ? head.headline : (t.card.now ?? t.card.goal);
  return (
    <div className="flex flex-col gap-1 py-0.5" data-topic-pin-line={t.id}>
      <Button variant="ghost" className="h-auto w-full items-start justify-start gap-2 px-2 py-1.5 font-normal whitespace-normal" onClick={() => setTopicPinOpen(true)} aria-label="展开议题卡">
        <TOPIC_ICON className="mt-0.5" />
        <span className={`min-w-0 flex-1 text-left text-sm leading-relaxed break-words ${head ? "font-medium text-foreground" : "text-foreground"}`} data-topic-headline="">
          {line}
        </span>
        <WhoStack room={t.room} people={people} />
        <span className="mt-0.5 ml-1 shrink-0 text-xs text-muted-foreground">
          {t.count} 条消息 · {topicWhen(t.last)}
        </span>
        <ChevronDown className="mt-0.5 text-muted-foreground" />
      </Button>
      {head && <TopicRefRow room={t.room} refs={head.refs} nos={head.nos} className="pb-1 pl-8" />}
    </div>
  );
}

/** 主分类 (#1838): 当前分类块 + 预设一点就换, 也能就地写自己的分类; 清空回到按标题推断 (标 "自动")。 */
function TagLine({ topic: t, save }: { topic: Topic; save: (p: TopicPatch) => Promise<void> }) {
  const tag = topicTagOf(t.title, t.tag);
  return (
    <Line label="分类">
      <span className="flex min-w-0 flex-wrap items-center gap-1.5" data-topic-tag={tag.name}>
        <KitTopicTag tag={tag} className="rounded py-0.5" />
        {tag.auto && <span className="text-xs text-muted-foreground">自动</span>}
        {TOPIC_TAG_PRESETS.filter((p) => p.name !== t.tag).map((p) => (
          <Button key={p.name} size="xs" variant="ghost" onClick={() => void save({ tag: p.name })}>
            {p.name}
          </Button>
        ))}
        <KitInlineEdit label="自定义分类" value={t.tag && !TOPIC_TAG_PRESETS.some((p) => p.name === t.tag) ? t.tag : ""} placeholder="自定义" allowEmpty maxLength={TOPIC_TAG_MAX} onSave={(x) => save({ tag: x.trim() || null })} optimistic className="text-xs" />
        {t.tag && (
          <Button size="xs" variant="ghost" className="text-muted-foreground" onClick={() => void save({ tag: null })}>
            改回自动
          </Button>
        )}
      </span>
    </Line>
  );
}

/** 钉在议题内页顶上的议题卡: 每项点了就地改 (KitInlineEdit), 改卡记录折在卡底, 每条可回退。 */
function PinnedCard({ topic: t, edits, people, channel, save, look }: { topic: Topic; edits?: TopicEdit[]; people: ReturnType<typeof topicPeople>; channel: string; save: (p: TopicPatch) => Promise<void>; look: ChatInfoView }) {
  // #25810: issue / PR 画成与群流卡同一套状态胶囊 (合入 / 进行中 / 已关一眼看出), 其余链接照旧
  const chips = look === "now" ? [] : linkRefs(t.links as (Topic["links"][number] & { state?: RefState })[], "");
  const plain = look === "now" ? t.links : t.links.filter((l) => !chips.some((r) => r.url === l.url));
  const thread = chats.thread(channel)?.items ?? [];
  const refText = (seq: number) => {
    const m = thread.find((x) => x.seq === seq);
    return m ? `#${seq} ${m.source.name}: ${textOf(m).split("\n")[0]}` : `#${seq}`;
  };
  const text = (label: string, v: string | undefined, key: "goal" | "now" | "story" | "conclusion", must = false) => (
    <Line label={label}>
      <KitInlineEdit label={label} value={v ?? ""} placeholder={UNSET} multiline allowEmpty={!must} maxLength={TOPIC_TEXT_MAX} onSave={(x) => save({ [key]: must ? x : x.trim() || null })} optimistic className="text-sm text-foreground" />
    </Line>
  );
  const log = [...(edits ?? [])].sort((a, b) => b.at - a.at || b.id - a.id);
  // 已被后来的一条回退掉的改动不再给回退键
  const undone = new Set(log.flatMap((e) => (e.reverted ? [e.reverted] : [])));
  const revert = (e: TopicEdit) =>
    void topics.revert(channel, t.id, e.id).then(
      () => kitToast.success(`已回退 ${topicEditLine(e).split(": ")[1] ?? ""}`),
      (x: Error) => kitToast.error(x.message, { retry: () => revert(e) }),
    );
  return (
    <KitBlock title="议题卡" icon={<TOPIC_ICON />} hint="Agent 只读这张卡和议题里的消息 · 点任一项就地改" className="h-auto gap-3 py-4" action={
        <span className="flex items-center gap-2 text-xs text-muted-foreground">
          {t.count} 条 · {topicWhen(t.last)}
          <Button size="xs" variant="ghost" onClick={() => setTopicPinOpen(false)} aria-label="收起议题卡">
            <ChevronUp />
            收起
          </Button>
        </span>
      }>
      <dl className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3 gap-y-2" data-topic-pin={t.id}>
        <TagLine topic={t} save={save} />
        {text("目标", t.card.goal, "goal", true)}
        {text("现在", t.card.now, "now")}
        {text("来龙去脉", t.card.story, "story")}
        {(t.status !== "open" || t.card.conclusion) && text("结论", t.card.conclusion, "conclusion")}
        {t.card.refs.length > 0 && (
          <Line label="引用">
            <span className="flex flex-wrap gap-1.5">
              {t.card.refs.map((s) => (
                <Button key={s} size="xs" variant="secondary" className="max-w-80" title="在群聊中查看" asChild>
                  <NavLink href={link("chat", channel, String(s))}>
                    <span className="truncate">{refText(s)}</span>
                  </NavLink>
                </Button>
              ))}
            </span>
          </Line>
        )}
        {t.links.length > 0 && (
          <Line label="关联">
            <span className="flex flex-wrap items-center gap-1.5" data-topic-links="">
              {chips.map((r) => (
                <KitLinkRef key={r.url} value={r} />
              ))}
              {plain.map((l) => (
                <Button key={l.url} size="xs" variant="outline" className="max-w-80" asChild>
                  <a href={l.url} target="_blank" rel="noreferrer">
                    <span className="truncate">{linkLabel(l)}</span>
                    {/* 带标题时标题盖住了站点, 后面跟灰字真实域名 (#1991) */}
                    {l.title && hostOf(l.url) && <span className="shrink-0 font-normal text-muted-foreground">{hostOf(l.url)}</span>}
                  </a>
                </Button>
              ))}
            </span>
          </Line>
        )}
        <Line label="参与">
          {look === "now" ? (
            <span className="flex min-w-0 items-center gap-2">
              <WhoStack room={channel} people={people} />
              <span className="truncate text-xs text-muted-foreground">
                {people.map((p) => p.name).join(", ")}
                {t.peopleMore ? ` 等 ${people.length + t.peopleMore} 人` : ""}
              </span>
            </span>
          ) : (
            <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1" data-topic-people="">
              <WhoStack room={channel} people={people} />
              {people.map((p) => (
                <span key={p.id} className="text-xs break-words text-foreground">
                  {p.name}
                </span>
              ))}
              {t.peopleMore ? <span className="text-xs text-muted-foreground">等 {people.length + t.peopleMore} 人</span> : null}
            </span>
          )}
        </Line>
      </dl>
      {log.length > 0 && (
        <KitFold title="改卡记录" summary={`${log.length} 次 · 最近 ${topicEditLine(log[0]!)}`}>
          <KitRowGroup empty={false}>
            {log.map((e) => (
              <KitRow
                key={e.id}
                size="sm"
                title={topicEditLine(e)}
                sub={`${editValueText(e.field, e.before)} → ${editValueText(e.field, e.after)} · ${topicWhen(e.at)}`}
                lines={2}
                attrs={{ "data-topic-edit": String(e.id) }}
                actions={
                  undone.has(e.id) ? (
                    <span className="text-xs text-muted-foreground">已回退</span>
                  ) : (
                    <Button size="xs" variant="ghost" onClick={() => revert(e)} aria-label={`回退 ${topicEditLine(e)}`}>
                      <Undo2 />
                      回退
                    </Button>
                  )
                }
              />
            ))}
          </KitRowGroup>
        </KitFold>
      )}
    </KitBlock>
  );
}

const hostOf = (url: string): string | undefined => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return undefined;
  }
};
