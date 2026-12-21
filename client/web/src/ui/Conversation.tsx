import { CTX_SOURCE_TYPE, FLOW_SOURCE_TYPE, agentWorkBusy, chatRepo, parseMsgCard, turnFoldBrief, turnFolds, type CtxChatBot, type MsgCard } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { ArrowLeft, ListChecks, PanelRight } from "lucide-react";
import { Badge } from "@hx/ui/ui/badge";
import { AgentIcon } from "./kit";
import { Fragment, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { kitToast } from "./kit/feedback";
import { useChats, useFaces, useFeed, usePresence, useUser, useVisible } from "../app/hooks";
import { NavLink } from "../app/nav-link";
import { link, nav } from "../app/router";
import { chats, textOf, titleOf, type Message } from "../core/chats";
import { HARNESS } from "../core/constants";
import { faces } from "../core/faces";
import { seenOf } from "../core/unread";
import { Tabs, TabsList, TabsTrigger } from "@hx/ui/ui/tabs";
import { Composer, type ComposerHandle } from "./Composer";
import { FEED_MODES, useFeedFilter, type FeedMode } from "./chat/feed/feed-filter";
import { collectable, pickFrom, picked as pickedSeqs, takenSeqs, titleFrom, topicOpenKey, topicStream, withRepo, type Pick } from "../core/topic-model";
import { topics, useTopics } from "../core/topics";
import { TopicTray, type TrayDraft } from "./chat/topic/TopicTray";
import { AnchorLine } from "./chat/topic/AnchorLine";
import { PutInto } from "./chat/topic/PutInto";
import { openTopic, setRailTab, TOPIC_ICON, TOPIC_POINT, useRailTab } from "./chat/topic/parts";
import { useAttach } from "./chat/Attach";
import { RepoChip, REPO_POINT } from "./chat/RepoChip";
import type { ForwardMode } from "./chat/ForwardDialog";
import { PROFILE_DM, PROFILE_GROUP } from "./chat/ProfileParts";
import { DeleteConfirm, SelectBar } from "./chat/SelectBar";
import { canFavorite, deleteKind } from "./chat/msg-perms";
import { railOf, tasksIn, waitingOf } from "./chat/chat-tasks";
import { ChatApprovals, ChatWorkRail } from "./chat/ChatTasks";
import { AgentChat } from "./chat/MentionDelivery";
import { useAnswer } from "./agent/useAnswer";
import { MessageItem, PendingItem, type MessageActions } from "./MessageItem";
import { BridgeReplies, goToMsg, useBridge } from "./chat/BridgeConv";
import { ChatImages, isImage } from "./MessageParts";
import { DEFAULT_TODO_GROUP } from "../core/todos";
import { useTodoDetail, useTodosIf } from "./todo/actions";
import { TodoChips, todosBySrc } from "./todo/TodoChips";
import { ChatAgentRail, ChatScroll, ChatStatusLine, JumpPill, startsRun, type RowAction, UNREAD_MAX_PAGES, UnreadLine, useChatScroll, useUnreadJump } from "./chat-view";
import { readersLine, typingLine, workRail } from "./chat/bot-presence";
import { AgentFaceView } from "./chat/AgentFace";
import { useThreadCards, workOf } from "./chat/AgentWork";
import { agentTag, CONNECT_AGENT } from "./chat/agent-kinds";
import { AgentConnect } from "./chat/connect/AgentConnect";
import { isGroupChat } from "./chat/info/model";
import { useInfoWho } from "./chat/info/who";
import { useChatBots } from "../core/ctx";
import { KitLoading } from "./kit";
import { TurnFoldRow } from "./chat/MsgCard";

const ForwardDialog = lazy(() => import("./chat/ForwardDialog"));
// 回合卡 (#687) 与议题卡, 结论卡 (#832) 自成一张; 只有回合卡 (带 face) 参与旧回合折叠
const isFaceCard = (m: Message): boolean => m.kind === "event" && Boolean((m.data?.card as { face?: unknown } | undefined)?.face);
const isTurnCard = (m: Message): boolean => isFaceCard(m) || (m.kind === "event" && Boolean(m.data?.topic));
const turnCardOf = (m: Message): MsgCard | null => {
  if (!isFaceCard(m) || m.deleted) return null;
  const c = parseMsgCard((m.data as { card?: unknown } | undefined)?.card);
  return c && typeof c !== "string" ? c : null;
};
type Fwd = { items: Message[]; mode: ForwardMode };

// focus: 打开时要定位的消息 seq (收藏, 总览跳来)
export function Conversation({ channel, focus, narrow, pane, onPane }: { channel: string; focus?: number; narrow: boolean; pane: boolean; onPane: () => void }) {
  useChats();
  const meta = chats.meta(channel);
  const thread = chats.thread(channel);
  // 发进议题的待发消息在议题里显示 (#832)
  const pending = chats.outbox.of(channel).filter((p) => !p.topic);
  const me = useUser();
  const pres = usePresence(channel);
  const visible = useVisible();
  const [reply, setReply] = useState<Message | null>(null);
  const feedView = useFeedFilter();
  const [selected, setSelected] = useState<Set<number> | null>(null);
  const [fwd, setFwd] = useState<Fwd | null>(null);
  const [removing, setRemoving] = useState<Message | null>(null);
  // 议题 (#832): 开成议题 / 拉出议题的选择态 (起点 + 去掉的勾选) 与托盘; 放进议题… 的弹层
  useTopics();
  const [tray, setTray] = useState<{ mode: "at" | "pull"; pick: Pick | null; draft: TrayDraft } | null>(null);
  const [agentAt, setAgentAt] = useState(false);
  const [busy, setBusy] = useState(false);
  const [putting, setPutting] = useState<Message | null>(null);
  const composer = useRef<ComposerHandle | null>(null);
  const railTab = useRailTab();
  const openCount = topics.openCount(channel);
  // 同一 Agent 已结束的旧回合卡收在最新那张上面 (#827, 切点 ui.chat.turn.fold), 点开的那组记下最新卡的 seq
  const [unfold, setUnfold] = useState<Set<number>>(() => new Set());

  useFaces();
  useEffect(() => {
    void chats.loadThread(channel).catch((e: Error) => kitToast.error(e.message));
    void topics.load(channel).catch(() => undefined);
  }, [channel]);
  const room = Boolean(meta?.members);
  useEffect(() => {
    if (room) faces.room(channel, meta?.updated);
  }, [channel, room, meta?.updated]);

  // 新消息到达时, 只有本来就在底部才跟着滚, 往上翻历史时不打扰; 滚到顶取更早的一页
  const count = (thread?.items.length ?? 0) + pending.length;
  const { box, stick, onScroll, away, measure, toBottom } = useChatScroll(count, () => (thread?.more && thread.synced ? chats.loadThread(channel) : undefined));
  const myUid = me?.id;
  const seenItems = useMemo(() => (thread?.items ?? []).map((m) => seenOf(m, myUid)), [thread?.items, myUid]);
  // 往前取页直到打开前的已读位置到本地, 给 "n 条未读" 跳过去
  const reach = useCallback(
    async (read: number) => {
      for (let i = 0; i < UNREAD_MAX_PAGES; i++) {
        const t = chats.thread(channel);
        if (!t?.more || (t.items[0]?.seq ?? 0) <= read) return;
        stick.current = false;
        await chats.loadThread(channel);
      }
    },
    [channel, stick],
  );
  const jump = useUnreadJump({ items: seenItems, read: meta ? (meta.read ?? 0) : undefined, more: Boolean(thread?.more), gap: thread?.gap, synced: Boolean(thread?.synced), skip: Boolean(focus), reach, box, away, measure, toBottom });

  // 看得见才算读过: 页面在前台时上报, 切回来再补
  const top = thread?.items[thread.items.length - 1]?.seq ?? 0;
  useEffect(() => {
    if (visible && meta) chats.markRead(channel);
  }, [channel, top, visible, meta]);

  // 定位: 消息已在本地就滚过去; 打开会话后第一页到了再试一次
  const loaded = Boolean(thread?.synced);
  // 收在桥接线程里的先展开那串, 滚过去亮一下 (#861)
  useEffect(() => {
    if (!focus) return;
    stick.current = false;
    requestAnimationFrame(() => goToMsg(focus));
  }, [focus, loaded]);

  // 选择态下点消息切换勾选 (起点之后的才有勾选框); 菜单 "拉出议题" 进选择态 (act 不随状态换, 经 ref 取最新)
  const pickToggle = useRef<((m: Message) => void) | null>(null);
  const pullFrom = useRef<(m: Message) => void>(() => undefined);
  const act = useMemo<MessageActions>(
    () => ({
      onPull: (m) => pullFrom.current(m),
      onPutInto: (m) => setPutting(m),
      onReply: (m) => setReply(m),
      onForward: (m) => setFwd({ items: [m], mode: "each" }),
      onSelect: (m) =>
        pickToggle.current ? pickToggle.current(m) : setSelected((old) => {
          const next = new Set(old ?? []);
          if (next.has(m.seq)) next.delete(m.seq);
          else next.add(m.seq);
          return next;
        }),
      onDelete: (m) => setRemoving(m),
    }),
    [],
  );
  // 精选: 收录到别的日报 / 周报群 (#416)
  const all = chats.snapshot().chats;
  const picks = useMemo(() => all.filter((c) => c.digest && c.channel !== channel).map((c) => ({ channel: c.channel, title: titleOf(c) })), [all, channel]);
  // 查看大图时左右翻的范围: 本会话已加载的图片 (#416)
  const images = useMemo(() => (thread?.items ?? []).flatMap((m) => (m.kind === "event" && !m.deleted && m.data.file && isImage(m.data.file) ? [m.data.file] : [])), [thread?.items]);
  const picked = (thread?.items ?? []).filter((m) => selected?.has(m.seq) && !m.deleted);
  const myId = me ? `user:${me.id}` : "";
  const typing = pres.typing.filter((t) => t.id !== myId);
  // 页头次行: 人数, 云 Agent 在听, 本地 Agent 在读 (#351)
  const bots = useChatBots(channel);
  // 输入框上方的工作轨 (#712): 工作中的桥接 / 读写 Agent 与它此刻在做什么; 头像只读服务端解析的 agent.face (#711)
  // 点胶囊里的一行打开和它的临时窗口 (#773): 看进展与回复
  const [talk, setTalk] = useState<CtxChatBot | null>(null);
  // 每行带它在本群做的活 (#779, 切点 ui.chat.agent.work); 有在做或需要你看的进度卡, 在线状态里没它也列进来
  const threadCards = useThreadCards(channel);
  const railRows = workRail(typing);
  const agentRail = [
    ...railRows.map((r) => ({ ...r, bot: bots?.find((b) => b.id === r.id), running: true })),
    ...(bots ?? []).filter((b) => b.joined && !railRows.some((r) => r.id === b.id)).map((b) => ({ id: b.id, name: b.name, text: "", live: false, bot: b, running: false })),
  ].flatMap(({ bot, running, ...r }) => {
    const work = workOf(bot, r.id, threadCards, r.live ? r.text.slice(r.name.length).replace(/^[:：\s]+/, "") : "");
    if (!running && !(work && agentWorkBusy(work))) return [];
    return [{ id: r.id, name: r.name, text: r.text, work, running: running || work?.state.key === "working", face: <AgentFaceView face={bot?.face} name={r.name} size="sm" seed={r.id} />, ...(bot ? { onOpen: () => setTalk(bot) } : {}) }];
  });
  const listeningNames = pres.listening.map((l) => l.name);
  const subline = [meta?.members ? `${meta.members} 人` : "", pres.listening.length ? `${pres.listening.map((l) => l.name).join(", ")} 在听` : "", readersLine(bots?.filter((b) => b.joined)), openCount ? `${openCount} 个议题进行中` : ""].filter(Boolean).join(" · ");
  // 操作权限按群身份 (#416, 对照安卓 GroupHandler.actions); 主账号在服务端也算所有群的管理员
  const owner = me?.role === "owner";
  const role = meta?.role;
  // 待办 (点子待办插件): 消息下挂它生出来的待办, 顶栏进本群看板; 按账号独享 (#200), 各看各的, 没启用时接口 404 就是空表
  const allTodos = useTodosIf(true);
  const bySrc = useMemo(() => todosBySrc(allTodos, channel), [allTodos, channel]);
  // 桥接线程 (#861, 切点 ui.chat.message.fold-into-card): 我 @ 它的那条留在原位, 补充与它的回复挂在下面
  const bridge = useBridge(thread?.items, me?.id);
  const bySeq = useMemo(() => new Map((thread?.items ?? []).map((m) => [m.seq, m])), [thread?.items]);
  const hasTodo = channel === DEFAULT_TODO_GROUP || allTodos.some((t) => t.channel === channel);
  const [openTodo, , todoDetail] = useTodoDetail((ch, seq) => nav("chat", ch, String(seq)));
  // 本群的 Agent 任务 (#416 P0-5, 对照安卓 ChatWorkRail / TaskApproval): 页头工作轨, 输入框上方等你确认的卡
  const snap = useFeed();
  const [answer, answerDialog] = useAnswer();
  const tasks = useMemo(() => tasksIn(snap, channel), [snap, channel]);
  const waiting = useMemo(() => waitingOf(tasks), [tasks]);
  const rail = useMemo(() => railOf(tasks, HARNESS), [tasks]);
  const toCard = (id: string) => document.querySelector(`[data-slot="chat-approvals"] [data-task="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest" });
  // 附件 (#416): 拖入, 粘贴, "+" 菜单的 图片 / 文件; 有引用时一并带上
  const attach = useAttach((files) => {
    chats.sendFiles(channel, files, { reply: reply ?? undefined });
    setReply(null);
    toBottom();
  });
  // 接入 Agent (#565, 主人: "在 "更多" 里都要有一个选项是 "接入 Agent""): 与群成员的 + 打开同一个接入窗口; 私聊, 备忘没有
  const who = useInfoWho(channel);
  const [connect, setConnect] = useState(false);
  const canConnect = Boolean(who && isGroupChat(who));
  // 议题 (#832): 群流排法 (切点 ui.chat.topic.stream), 开成议题 / 拉出议题的选择态 (起点与勾选取服务端 topic-anchor)
  const items = thread?.items;
  const rows = useMemo(() => topicStream(items ?? []), [items]);
  // 折叠只看群流里画出来的回合卡 (议题内与挂在桥接线程里的不算)
  const folds = useMemo(() => turnFolds(rows.filter(({ m }) => !bridge.hidden.has(m.seq)).map(({ m }) => ({ seq: m.seq, from: m.source.id, card: turnCardOf(m) }))), [rows, bridge.hidden]);
  const foldOwner = useMemo(() => new Map([...folds.under].flatMap(([last, olds]) => olds.map((s) => [s, last] as const))), [folds]);
  const taken = useMemo(() => takenSeqs(items ?? []), [items]);
  const cands = useMemo(() => rows.filter((r) => collectable(r.m, taken)).map((r) => r.m.seq), [rows, taken]);
  const pick = tray?.pick ?? null;
  const chosen = pick ? pickedSeqs(cands, pick) : [];
  const total = pick ? cands.filter((x) => x >= pick.anchor).length : 0;
  pickToggle.current = pick
    ? (m) =>
        setTray((t) => {
          if (!t?.pick) return t;
          const off = new Set(t.pick.off);
          if (off.has(m.seq)) off.delete(m.seq);
          else off.add(m.seq);
          return { ...t, pick: { ...t.pick, off } };
        })
    : null;
  const prefKey = topicOpenKey(me?.id ?? "", channel);
  const prefill = () => {
    const d = composer.current?.draft();
    return d ? titleFrom(d.text, d.tags) : "";
  };
  // 起点要等服务端回来再算, 那时群流可能已多了几条: 经 ref 取最新的候选
  const candsNow = useRef(cands);
  candsNow.current = cands;
  const begin = async (mode: "at" | "pull", quote: number | undefined, title: string) => {
    const a = await topics.anchor(channel, quote).catch(() => null);
    const cands = candsNow.current;
    const start = a && cands.includes(a.anchor) ? a.anchor : (quote ?? cands[0]);
    if (start === undefined) return void kitToast("群里还没有能收进议题的消息");
    stick.current = false;
    setTray((t) => ({ mode, pick: pickFrom(cands, start, a && a.anchor === start ? a.seqs : cands.filter((x) => x >= start)), draft: { title: t?.draft.title || title, links: t?.draft.links ?? [] } }));
  };
  pullFrom.current = (m) => {
    setSelected(null);
    void begin("pull", m.seq, titleFrom(textOf(m)));
  };
  // 文字里有 @Agent 才出开关; 记住开着的就直接进选择态
  useEffect(() => {
    if (!agentAt) return setTray((t) => (t?.mode === "at" ? null : t));
    // 群流第一页到了才算得出起点 (草稿里带着 @Agent 打开会话时, 开关先于消息到)
    if (tray || !loaded) return;
    if (localStorage.getItem(prefKey) === "1") void begin("at", reply?.seq, prefill());
    else setTray({ mode: "at", pick: null, draft: { title: "", links: [] } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentAt, loaded]);
  const toggleOpen = (on: boolean) => {
    localStorage.setItem(prefKey, on ? "1" : "0");
    if (on) void begin("at", reply?.seq, prefill());
    else setTray((t) => t && { ...t, pick: null });
  };
  const body = (text?: string) => ({ title: tray?.draft.title.trim() || titleFrom(text ?? ""), links: withRepo(tray?.draft.links ?? [], chatRepo(meta)?.url), anchor: pick?.anchor, seqs: chosen });
  const submit = async () => {
    if (!tray?.pick) return;
    if (tray.mode === "at") return composer.current?.send();
    setBusy(true);
    try {
      const b = body();
      await topics.create(channel, { ...b, goal: b.title });
      setTray(null);
      kitToast.success("议题已开");
    } catch (e) {
      kitToast.error((e as Error).message, { retry: () => void submit() });
    } finally {
      setBusy(false);
    }
  };
  // 发送并开议题: 先开议题 (收选中的消息), 再把 @ 这句发进议题, 进议题看 Agent 干活; 失败草稿放回
  const intercept =
    tray?.mode === "at" && tray.pick
      ? (text: string, mentions: string[], rep: Message | null) =>
          (async () => {
            setBusy(true);
            try {
              const t = await topics.create(channel, { ...body(text), goal: text });
              chats.send(channel, text, { mentions, topic: t.id, ...(rep ? { reply: rep } : {}) });
              setTray({ mode: "at", pick: null, draft: { title: "", links: [] } });
              openTopic(channel, t.id);
            } catch (e) {
              kitToast.error((e as Error).message);
              throw e;
            } finally {
              setBusy(false);
            }
          })()
      : undefined;
  const topicsShown = pane && railTab === "topics";
  const extras: RowAction[] = canConnect ? [...attach.extras, { id: "agent", label: CONNECT_AGENT, icon: <AgentIcon />, run: () => setConnect(true) }] : attach.extras;

  // 工作流 (#819) 以创建者的账号发, 但说话的是工作流, 不算我发的
  const mineOf = (m: Message) => Boolean(me && m.by === me.id && m.source.type !== FLOW_SOURCE_TYPE);
  const nameOf = (m: Message) => (m.source.type === CTX_SOURCE_TYPE && bots?.find((b) => b.id === m.source.id)?.name) || faces.name(m);
  // 线程里引用根的那条不再画引用块 (根就在这串正上方, #861), 同一个根下各串样子一致
  const unquoted = (x: Message): Message => {
    const { reply, ...rest } = x;
    void reply;
    return rest;
  };
  // 一条消息照群流画 (桥接线程里的也是, #861): 选择态 (#832) 起点之前淡显, 起点及之后能收的带勾选框
  const draw = (m: Message, head: boolean, folded?: readonly Message[]) => {
    const inPick = pick && cands.includes(m.seq) && m.seq >= pick.anchor;
    return (
      <MessageItem
        m={m}
        mine={mineOf(m)}
        role={role}
        owner={owner}
        act={act}
        selecting={pick ? Boolean(inPick) : selected !== null}
        selected={pick ? Boolean(inPick && !pick.off.has(m.seq)) : Boolean(selected?.has(m.seq))}
        head={head}
        name={nameOf(m)}
        tag={agentTag(m.source, meta?.agents, listeningNames, bots)}
        picks={picks}
        folded={folded}
        dim={Boolean(pick && !inPick)}
      />
    );
  };

  return attach.wrap(
    <>
      <header className="flex items-center gap-2 border-b border-border px-3 py-2">
        {narrow && (
          <Button asChild size="icon-sm" variant="ghost" aria-label="返回">
            <NavLink href={link("chat")}>
              <ArrowLeft />
            </NavLink>
          </Button>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-3">
            <h2 className="truncate text-base font-semibold text-foreground">{meta ? titleOf(meta) : channel}</h2>
            {meta?.view === "feed" && (
              <Tabs value="chat" onValueChange={(m) => feedView.set({ mode: m as FeedMode })}>
                <TabsList>
                  {FEED_MODES.map(([m, label]) => (
                    <TabsTrigger key={m} value={m}>
                      {label}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
            )}
          </div>
          {/* 群的 Git 仓库 (#845, 切点 ui.chat.header.repo): 本群填的 > 映射的 hxoa 工作区继承的, 排在副标题前 */}
          <div className="flex min-w-0 items-center gap-2">
            <RepoChip repo={chatRepo(meta)} point={REPO_POINT.header} />
            <p className="min-w-0 truncate text-xs text-muted-foreground" title={subline}>{subline}</p>
          </div>
        </div>
        {/* 议题 N (#832): 打开右栏并切到 议题 页签 */}
        {canConnect && (
          <Button size="sm" variant={topicsShown ? "secondary" : "ghost"} aria-pressed={topicsShown} onClick={() => (setRailTab("topics"), !pane && onPane())} data-topic-header="">
            <TOPIC_ICON />
            议题
            {!!openCount && <Badge className="h-4 min-w-4 px-1 tabular-nums">{openCount}</Badge>}
          </Button>
        )}
        {hasTodo && (
          <Button asChild size="sm" variant="ghost">
            <NavLink href={link("chat", channel, "todo")}>
              <ListChecks />
              待办
            </NavLink>
          </Button>
        )}
        <Button size="icon-sm" variant={pane ? "secondary" : "ghost"} aria-label={meta?.kind === "dm" ? PROFILE_DM : PROFILE_GROUP} title={meta?.kind === "dm" ? PROFILE_DM : PROFILE_GROUP} aria-pressed={pane} onClick={onPane} data-profile-toggle="">
          <PanelRight />
        </Button>
      </header>
      {!selected && <ChatWorkRail rail={rail} onPick={toCard} />}
      <ChatImages.Provider value={images}>
      <ChatScroll
        box={box}
        onScroll={onScroll}
        lead={!thread && <KitLoading />}
        float={
          <>
            {jump.above && <JumpPill up {...jump.above} />}
            {jump.below && <JumpPill {...jump.below} />}
          </>
        }
      >
          {thread && (
            <div className="contents" data-point={TOPIC_POINT.stream}>
              {rows.map(({ m, folded }, i) => {
                // 挂在桥接线程里的 (#861) 画在根下面, 不在自己的时间位置画
                if (bridge.hidden.has(m.seq)) return m.seq === jump.line ? <UnreadLine key={m.id} /> : null;
                const prev = rows[i - 1]?.m;
                // 同一发送者 5 分钟内连发只在第一条画头像与名字; 回合卡与议题卡总画
                const head = startsRun(prev && { sender: prev.source.id, ts: prev.ts, broken: prev.deleted !== undefined, card: isTurnCard(prev) }, { sender: m.source.id, ts: m.ts, card: isTurnCard(m) });
                const made = bySrc.get(m.seq);
                const foldLast = foldOwner.get(m.seq);
                if (foldLast !== undefined && !unfold.has(foldLast)) return m.seq === jump.line ? <UnreadLine key={m.id} /> : null;
                const olds = folds.under.get(m.seq);
                const under = bridge.threads.get(m.seq);
                return (
                  <Fragment key={m.id}>
                    {m.seq === jump.line && <UnreadLine />}
                    {pick && m.seq === pick.anchor && <AnchorLine cands={cands} anchor={pick.anchor} onMove={(a) => setTray((t) => (t?.pick ? { ...t, pick: { ...t.pick, anchor: a } } : t))} />}
                    {olds && (
                      <TurnFoldRow
                        who={nameOf(m)}
                        briefs={olds.flatMap((s) => { const c = turnCardOf(thread.items.find((x) => x.seq === s)!); return c ? [turnFoldBrief(c)] : []; })}
                        open={unfold.has(m.seq)}
                        onToggle={() => setUnfold((u) => (u.has(m.seq) ? new Set([...u].filter((x) => x !== m.seq)) : new Set([...u, m.seq])))}
                      />
                    )}
                    {draw(m, head, folded)}
                    {made && !m.deleted && <TodoChips rows={made} all={allTodos} mine={mineOf(m)} open={openTodo} />}
                    {under && <BridgeReplies list={under} open={bridge.open} onToggle={bridge.toggle} name={(id) => nameOf(under.flatMap((t) => t.replies).map((s) => bySeq.get(s)).find((x) => x?.source.id === id) ?? m)} draw={(s) => { const x = bySeq.get(s); return x && draw(x.reply?.seq === m.seq ? unquoted(x) : x, true); }} />}
                  </Fragment>
                );
              })}
            </div>
          )}
          {pending.map((p) => (
            <PendingItem key={p.cid} p={p} onRetry={() => chats.outbox.retry(p.cid)} onDiscard={() => chats.outbox.discard(p.cid)} />
          ))}
      </ChatScroll>
      </ChatImages.Provider>
      <ChatAgentRail items={agentRail} />
      <ChatStatusLine>{typingLine(typing, Date.now(), true)}</ChatStatusLine>
      {!selected && <ChatApprovals tasks={waiting} pending={snap.pending} notice={snap.notice} onOption={answer} />}
      {!selected && tray && (
        <TopicTray mode={tray.mode} on={Boolean(tray.pick)} onToggle={toggleOpen} draft={tray.draft} onDraft={(d) => setTray((t) => t && { ...t, draft: d })} total={total} chosen={chosen.length} repo={chatRepo(meta)?.url} busy={busy} onCancel={() => setTray((t) => (t?.mode === "pull" ? null : t && { ...t, pick: null }))} onSubmit={() => void submit()} />
      )}
      {selected ? (
        <SelectBar channel={channel} items={picked} can={{ favorite: canFavorite(), delete: deleteKind(role, owner) }} onForward={(mode) => setFwd({ items: picked, mode })} onDone={() => setSelected(null)} />
      ) : (
        <Composer
          key={channel}
          channel={channel}
          meta={meta}
          reply={reply}
          onClearReply={() => setReply(null)}
          extras={extras}
          onAgentAt={setAgentAt}
          intercept={intercept}
          handle={composer}
        />
      )}
      {talk && <AgentChat channel={channel} bot={talk} name={talk.name} onClose={() => setTalk(null)} />}
      {todoDetail}
      {answerDialog}
      {connect && who && <AgentConnect channel={channel} onClose={() => setConnect(false)} canPoll={who.accountOwner} />}
      {putting && <PutInto channel={channel} m={putting} onClose={() => setPutting(null)} />}
      {removing && <DeleteConfirm open channel={channel} items={[removing]} kind={deleteKind(role, owner)} onDone={() => setRemoving(null)} />}
      {fwd && (
        <Suspense fallback={null}>
          <ForwardDialog
            items={fwd.items}
            mode={fwd.mode}
            from={meta ? titleOf(meta) : channel}
            onClose={(done) => {
              setFwd(null);
              if (done) setSelected(null);
            }}
          />
        </Suspense>
      )}
    </>,
    "flex h-full min-h-0 flex-col",
  );
}
