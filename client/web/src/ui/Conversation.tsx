import { useChatInfoLook } from "./chat/ui25810/look";
import { HeaderPeople, HeaderRepo } from "./chat/ui25810/HeaderInfo";
import { AgentStatusBar, failsOf } from "./chat/ui25810/AgentStatusBar";
import { CTX_SOURCE_TYPE, FLOW_SOURCE_TYPE, chatRepo, parseMsgCard, type MsgCard } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { ArrowLeft, ListChecks, PanelRight } from "lucide-react";
import { Badge } from "@hx/ui/ui/badge";
import { AgentIcon, KitLoading } from "./kit";
import { Fragment, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { kitToast } from "./kit/feedback";
import { useChats, useFaces, useFeed, useLiveTurns, usePresence, useUser, useVisible } from "../app/hooks";
import { liveTurns } from "../core/live-turns";
import { liveMerge } from "../core/live-turns-model";
import { useChatFlow, useTurnLayout } from "../core/appearance";
import { OneFlow } from "./chat/onecard/Flow";
import { NavLink } from "../app/nav-link";
import { link } from "../app/router";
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
import { useAnswer } from "./agent/useAnswer";
import { LIVE_ACT, MessageItem, PendingItem, type MessageActions } from "./MessageItem";
import { BridgeReplies, RootReplies, useBridge } from "./chat/BridgeConv";
import { DiscussBlock } from "./chat/DiscussBlock";
import { useRevealFocus } from "./chat/reveal";
import { LinkPass, LocateKey, MovedHint, railJump, turnUpd, useTurnRows } from "./chat/TurnLayout";
import { ChatImages, isImage } from "./MessageParts";
import { DEFAULT_TODO_GROUP } from "../core/todos";
import { useTodosIf } from "./todo/actions";
import { MessageSlot, MessageSlots } from "./pview/MessageSlot";
import { ChatAgentRail, ChatScroll, ChatStatusLine, JumpPill, startsRun, type RowAction, UNREAD_MAX_PAGES, UnreadLine, useChatScroll, useUnreadJump } from "./chat-view";
import { dropSpot, holdSpot, leaveStream, peekSpot, seenTop } from "./chat-view/ChatScroll";
import { readersLine, typingLine, workRail } from "./chat/bot-presence";
import { useThreadCards } from "./chat/AgentWork";
import { railRows, useAgentTalk } from "./chat/agent-rail";
import { agentTag, CONNECT_AGENT } from "./chat/agent-kinds";
import { AgentConnect } from "./chat/connect/AgentConnect";
import { isGroupChat } from "./chat/info/model";
import { useInfoWho } from "./chat/info/who";
import { useChatBots } from "../core/ctx";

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
  useFaces();
  useEffect(() => {
    void chats.loadThread(channel).catch((e: Error) => kitToast.error(e.message));
    void topics.load(channel).catch(() => undefined);
    // 进行中的回合卡在插件后端时不在消息里 (#22166): 打开 (刷新) 时取一次, 之后跟长连接的临时帧
    void liveTurns.load(channel);
  }, [channel]);
  const room = Boolean(meta?.members);
  useEffect(() => {
    if (room) faces.room(channel, meta?.updated);
  }, [channel, room, meta?.updated]);

  // 进行中的回合卡 (#22166, 同一个 MessageItem 照常画, 切点 ui.message.card): 首段插进 ev 的那一行原地换成临时卡此刻的样子 (位置不变), 还没有那一行的 (首段之前) 画在群流最后; 那一行落定或撤回了以它为准
  const liveList = useLiveTurns(channel);
  const merged = useMemo(() => liveMerge(liveList, thread?.items ?? []), [liveList, thread?.items]);
  const live = merged.tail;
  // 新消息到达时, 只有本来就在底部才跟着滚, 往上翻历史时不打扰; 滚到顶取更早的一页 (临时卡出现也算)
  const count = (thread?.items.length ?? 0) + pending.length + live.length;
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
  // 刚从这个群的议题出来 (#1088): 摆回进去前的位置, 不停在未读或底部; 离开群流时记下停在哪
  const [back] = useState(() => (focus ? null : peekSpot(channel)));
  useLayoutEffect(() => {
    const el = box.current;
    let stop = () => undefined as void;
    if (back && el) {
      dropSpot();
      stick.current = false;
      stop = holdSpot(el, back);
      measure();
    }
    return () => {
      stop();
      leaveStream(channel, box.current ?? el);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel]);
  const jump = useUnreadJump({ items: seenItems, read: meta ? (meta.read ?? 0) : undefined, more: Boolean(thread?.more), gap: thread?.gap, synced: Boolean(thread?.synced), skip: Boolean(focus || back), reach, box, away, measure, toBottom });

  // 上屏即读 (#530, 规则 3): 页面在前台时, 看得见的消息推进已读位置 (滚动, 新消息, 切回来都再看一眼); 贴底时整页都算看到
  // (折进卡里的, 系统行这些没有自己的行), 往上翻时只认露出来的; 上报 1 秒合并在 chats.readTo
  const top = thread?.items[thread.items.length - 1]?.seq ?? 0;
  const readOnScreen = () => void (visible && meta && box.current && chats.readTo(channel, stick.current ? top : seenTop(box.current)));
  useEffect(readOnScreen, [channel, top, visible, meta, away]);

  // 定位 (#2118, 切点 ui.chat.message.reveal): 缓存里有就先滚过去; 第一页到了再走 revealMsg, 没加载的往前取, 在议题或别的群换过去, 找不到给原因
  const loaded = Boolean(thread?.synced);
  // 收在桥接线程里的先展开那串, 滚过去亮一下 (#861)
  useRevealFocus({ channel }, focus, loaded, stick);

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
  // 输入框上方的工作轨 (#712): 工作中的桥接 / 读写 Agent 与它此刻在做什么; 头像只读服务端解析的 agent.face (#711); 点胶囊里的一行打开和它的临时窗口 (#773): 看进展与回复
  const [withTalk, talkDialog] = useAgentTalk();
  // 每行带它在本群做的活 (#779, 切点 ui.chat.agent.work); 有在做或需要你看的进度卡, 在线状态里没它也列进来; 与议题, 侧栏全局入口同一份行 (#1064)
  const threadCards = useThreadCards(channel);
  const agentRail = withTalk(railRows(channel, typing, bots, threadCards));
  const listeningNames = pres.listening.map((l) => l.name);
  // #25810 效果图版式; 出错的 Agent (失败 / 超时) 单独成一组, 给页头状态与底部出错条
  const infoLook = useChatInfoLook();
  const fails = failsOf(typing, bots);
  const subline = [meta?.members ? `${meta.members} 人` : "", pres.listening.length ? `${pres.listening.map((l) => l.name).join(", ")} 在听` : "", readersLine(bots?.filter((b) => b.joined)), openCount ? `${openCount} 个议题进行中` : ""].filter(Boolean).join(" · ");
  // 操作权限按群身份 (#416, 对照安卓 GroupHandler.actions); 主账号在服务端也算所有群的管理员
  const owner = me?.role === "owner";
  const role = meta?.role;
  // 待办 (点子待办插件): 顶栏进本群看板; 消息下挂的待办由插件经插槽 chat.message 给 (#1311); 按账号独享 (#200), 没启用时接口 404 就是空表
  const allTodos = useTodosIf(true);
  // 群流顺序 (#904, 切点 ui.chat.message.fold-into-card): 主流严格按 seq, 只有桥接 Agent 一回合的回复收成框, 框锚在首条的位置; 非桥接 (CLI 直发) 不进框 (#1059); 只 @ 一个 Agent 的那条收进它的回合卡卡顶 (#28146, bridge.asks), 不再单画; 消息照常在 ev, 接口与 CLI 照常读到
  const bridge = useBridge(thread ? merged.items : undefined, me?.id, bots);
  const bySeq = useMemo(() => new Map(merged.items.map((m) => [m.seq, m])), [merged.items]);
  const hasTodo = channel === DEFAULT_TODO_GROUP || allTodos.some((t) => t.channel === channel);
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
  const items = thread ? merged.items : undefined;
  const rows = useMemo(() => topicStream(items ?? []), [items]);
  // 云 Agent 群消息版式 (#1835, 切点 ui.chat.turn.layout): A 顶到最新留淡提示, B 卡在原位, 短回复与胶囊一点就跳过去
  const turnMode = useTurnLayout();
  const flow = useChatFlow();
  const { laid, out: turnOut } = useTurnRows(rows, turnMode, bridge.hidden);
  const railJumpNow = turnMode === "locate" ? railJump(turnOut, agentRail, (q) => turnUpd(bySeq.get(q))) : undefined;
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
  // 一条消息照群流画 (桥接线程里的也是, #861): 选择态 (#832) 起点之前淡显, 起点及之后能收的带勾选框; 回合卡带上收进卡顶的那条 (#28146)
  const draw = (m: Message, head: boolean, folded?: readonly Message[], acts: MessageActions = act, card?: ReactNode) => {
    const inPick = pick && cands.includes(m.seq) && m.seq >= pick.anchor;
    return (
      <MessageItem
        m={m}
        mine={mineOf(m)}
        role={role}
        owner={owner}
        act={acts}
        selecting={pick ? Boolean(inPick) : selected !== null}
        selected={pick ? Boolean(inPick && !pick.off.has(m.seq)) : Boolean(selected?.has(m.seq))}
        head={head}
        name={nameOf(m)}
        tag={agentTag(m.source, meta?.agents, listeningNames, bots)}
        picks={picks}
        folded={folded}
        dim={Boolean(pick && !inPick)}
        ask={bySeq.get(bridge.asks.get(m.seq) ?? 0)}
        card={card}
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
          {infoLook === "now" ? (
            <div className="flex min-w-0 items-center gap-2">
              <RepoChip repo={chatRepo(meta)} point={REPO_POINT.header} />
              <p className="min-w-0 truncate text-xs text-muted-foreground" title={subline}>{subline}</p>
            </div>
          ) : (
            <HeaderPeople channel={channel} members={meta?.members} bots={(bots ?? []).filter((b) => b.joined)} working={agentRail.length} failed={fails.length} />
          )}
        </div>
        {/* #25810: 仓库挪到右侧动作区, 与 议题 / 待办 / 右栏 同一排 */}
        {infoLook !== "now" && <HeaderRepo repo={chatRepo(meta)} />}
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
        onScroll={() => (onScroll(), readOnScreen())}
        lead={!thread && <KitLoading />}
        float={
          <>
            {jump.above && <JumpPill up {...jump.above} />}
            {jump.below && <JumpPill {...jump.below} />}
          </>
        }
      >
          {thread && (
            <MessageSlots channel={channel}>
            <div className="contents" data-point={TOPIC_POINT.stream}>
              {/* #2340 一件事一张卡 (外观 → 群聊信息 → 群流): 分组层 onecard/model.ts, 不走下面的桥接框与回合挪位 */}
              {flow === "card" ? <OneFlow channel={channel} rows={rows.map((r) => r.m)} all={items ?? []} typing={typing} me={me?.id} unread={jump.line} draw={(m, head, card) => draw(m, head, undefined, act, card)} act={act} /> : laid.map((x, i) => {
                if (x.moved) return <MovedHint key={`mv-${x.moved.card}`} name={(bySeq.get(x.moved.card) && nameOf(bySeq.get(x.moved.card)!)) || x.moved.from} card={x.moved.card} upd={x.moved.upd} near={x.moved.near} />;
                const { m, folded } = x.row;
                // 收进框里的 (#904) 只在框里画, 框在它首条的时间位置
                if (bridge.hidden.has(m.seq)) return m.seq === jump.line ? <UnreadLine key={m.id} /> : null;
                const prev = laid[i - 1]?.row?.m;
                // 同一发送者 5 分钟内连发只在第一条画头像与名字; 回合卡与议题卡总画
                const head = startsRun(prev && { sender: prev.source.id, ts: prev.ts, broken: prev.deleted !== undefined || (prev.kind === "event" && !!prev.data.systemLine), card: isTurnCard(prev) }, { sender: m.source.id, ts: m.ts, card: isTurnCard(m) });
                const box = bridge.threads.get(m.seq), disc = bridge.discussions.get(m.seq), replied = bridge.roots.get(m.seq);
                const body = (
                  <>
                    {m.seq === jump.line && <UnreadLine />}
                    {pick && m.seq === pick.anchor && <AnchorLine cands={cands} anchor={pick.anchor} onMove={(a) => setTray((t) => (t?.pick ? { ...t, pick: { ...t.pick, anchor: a } } : t))} />}
                    {box ? <BridgeReplies list={box} open={bridge.open} onToggle={bridge.toggle} draw={(s) => { const x = bySeq.get(s); return x && draw(x, true); }} /> : disc ? <DiscussBlock d={disc} bySeq={bySeq} open={bridge.open} onToggle={bridge.toggle} mine={mineOf} draw={(s) => { const x = bySeq.get(s); return x && draw(x, true); }} /> : draw(m, head, folded)}
                    {turnOut.locate.has(m.seq) && <LocateKey card={turnOut.locate.get(m.seq)!} mine={mineOf(m)} />}
                    {!m.deleted && <MessageSlot seq={m.seq} mine={mineOf(m)} />}
                    {replied && <RootReplies list={replied} nameOf={(id) => bots?.find((b) => b.id === id)?.name ?? id} />}
                  </>
                );
                // A 版式离得近 (#29821): 原位到卡之间的几条左侧串一条虚线
                return turnOut.link.has(m.seq) ? <LinkPass key={m.id}>{body}</LinkPass> : <Fragment key={m.id}>{body}</Fragment>;
              })}
            </div>
            </MessageSlots>
          )}
          {thread && live.map((m) => <Fragment key={m.id}>{draw(m, true, undefined, LIVE_ACT)}</Fragment>)}
          {pending.map((p) => (
            <PendingItem key={p.cid} p={p} onRetry={() => chats.outbox.retry(p.cid)} onDiscard={() => chats.outbox.discard(p.cid)} />
          ))}
      </ChatScroll>
      </ChatImages.Provider>
      {infoLook === "now" ? (
        <>
          <ChatAgentRail items={agentRail} jump={railJumpNow} />
          <ChatStatusLine>{typingLine(typing, Date.now(), true)}</ChatStatusLine>
        </>
      ) : (
        <AgentStatusBar channel={channel} items={agentRail} fails={fails} bots={bots} jump={railJumpNow} people={typingLine(typing.filter((t) => !t.id.startsWith("ctx:")), Date.now(), true)} />
      )}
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
          pasteImages
        />
      )}
      {talkDialog}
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
