import { CTX_SOURCE_TYPE, agentWorkBusy, parseMsgCard, turnFoldBrief, turnFolds, type CtxChatBot, type MsgCard } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { ArrowLeft, ListChecks, PanelRight } from "lucide-react";
import { AgentIcon } from "./kit";
import { Fragment, lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { kitToast } from "./kit/feedback";
import { useChats, useFaces, useFeed, usePresence, useUser, useVisible } from "../app/hooks";
import { go, nav } from "../app/router";
import { chats, titleOf, type Message } from "../core/chats";
import { HARNESS } from "../core/constants";
import { faces } from "../core/faces";
import { seenOf } from "../core/unread";
import { Composer } from "./Composer";
import { useAttach } from "./chat/Attach";
import type { ForwardMode } from "./chat/ForwardDialog";
import { PROFILE_DM, PROFILE_GROUP } from "./chat/ProfileParts";
import { DeleteConfirm, SelectBar } from "./chat/SelectBar";
import { canFavorite, deleteKind } from "./chat/msg-perms";
import { railOf, tasksIn, waitingOf } from "./chat/chat-tasks";
import { ChatApprovals, ChatWorkRail } from "./chat/ChatTasks";
import { AgentChat } from "./chat/MentionDelivery";
import { useAnswer } from "./agent/useAnswer";
import { MessageItem, PendingItem, type MessageActions } from "./MessageItem";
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
// 回合卡 (#687) 自成一张, 前后都重新画头像与名字
const isTurnCard = (m: Message): boolean => m.kind === "event" && Boolean((m.data?.card as { face?: unknown } | undefined)?.face);
const turnCardOf = (m: Message): MsgCard | null => {
  if (!isTurnCard(m) || m.deleted) return null;
  const c = parseMsgCard((m.data as { card?: unknown } | undefined)?.card);
  return c && typeof c !== "string" ? c : null;
};
type Fwd = { items: Message[]; mode: ForwardMode };

// focus: 打开时要定位的消息 seq (收藏, 总览跳来)
export function Conversation({ channel, focus, narrow, pane, onPane }: { channel: string; focus?: number; narrow: boolean; pane: boolean; onPane: () => void }) {
  useChats();
  const meta = chats.meta(channel);
  const thread = chats.thread(channel);
  const pending = chats.outbox.of(channel);
  const me = useUser();
  const pres = usePresence(channel);
  const visible = useVisible();
  const [reply, setReply] = useState<Message | null>(null);
  const [selected, setSelected] = useState<Set<number> | null>(null);
  const [fwd, setFwd] = useState<Fwd | null>(null);
  const [removing, setRemoving] = useState<Message | null>(null);
  // 同一 Agent 已结束的旧回合卡收在最新那张上面 (#827, 切点 ui.chat.turn.fold), 点开的那组记下最新卡的 seq
  const [unfold, setUnfold] = useState<Set<number>>(() => new Set());
  const folds = useMemo(() => turnFolds((thread?.items ?? []).map((m) => ({ seq: m.seq, from: m.source.id, card: turnCardOf(m) }))), [thread?.items]);
  const foldOwner = useMemo(() => new Map([...folds.under].flatMap(([last, olds]) => olds.map((s) => [s, last] as const))), [folds]);

  useFaces();
  useEffect(() => {
    void chats.loadThread(channel).catch((e: Error) => kitToast.error(e.message));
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
  useEffect(() => {
    if (!focus) return;
    stick.current = false;
    requestAnimationFrame(() => document.getElementById(`m-${focus}`)?.scrollIntoView({ block: "center" }));
  }, [focus, loaded]);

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
  const subline = [meta?.members ? `${meta.members} 人` : "", pres.listening.length ? `${pres.listening.map((l) => l.name).join(", ")} 在听` : "", readersLine(bots?.filter((b) => b.joined))].filter(Boolean).join(" · ");
  // 操作权限按群身份 (#416, 对照安卓 GroupHandler.actions); 主账号在服务端也算所有群的管理员
  const owner = me?.role === "owner";
  const role = meta?.role;
  // 待办 (点子待办插件): 消息下挂它生出来的待办, 顶栏进本群看板; 按账号独享 (#200), 各看各的, 没启用时接口 404 就是空表
  const allTodos = useTodosIf(true);
  const bySrc = useMemo(() => todosBySrc(allTodos, channel), [allTodos, channel]);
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
  const extras: RowAction[] = canConnect ? [...attach.extras, { id: "agent", label: CONNECT_AGENT, icon: <AgentIcon />, run: () => setConnect(true) }] : attach.extras;

  return attach.wrap(
    <>
      <header className="flex items-center gap-2 border-b border-border px-3 py-2">
        {narrow && (
          <Button size="icon-sm" variant="ghost" aria-label="返回" onClick={() => go({ name: "chats" })}>
            <ArrowLeft />
          </Button>
        )}
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-semibold text-foreground">{meta ? titleOf(meta) : channel}</h2>
          <p className="truncate text-xs text-muted-foreground" title={subline}>{subline}</p>
        </div>
        {hasTodo && (
          <Button size="sm" variant="ghost" onClick={() => nav("chat", channel, "todo")}>
            <ListChecks />
            待办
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
          {thread?.items.map((m, i) => {
            const prev = thread.items[i - 1];
            // 同一发送者 5 分钟内连发只在第一条画头像与名字; 回合卡总画
            const head = startsRun(prev && { sender: prev.source.id, ts: prev.ts, broken: prev.deleted !== undefined, card: isTurnCard(prev) }, { sender: m.source.id, ts: m.ts, card: isTurnCard(m) });
            const made = bySrc.get(m.seq);
            const mine = Boolean(me && m.by === me.id);
            const foldLast = foldOwner.get(m.seq);
            if (foldLast !== undefined && !unfold.has(foldLast)) return m.seq === jump.line ? <UnreadLine key={m.id} /> : null;
            const olds = folds.under.get(m.seq);
            return (
              <Fragment key={m.id}>
                {m.seq === jump.line && <UnreadLine />}
                {olds && (
                  <TurnFoldRow
                    who={(m.source.type === CTX_SOURCE_TYPE && bots?.find((b) => b.id === m.source.id)?.name) || faces.name(m)}
                    briefs={olds.flatMap((s) => { const c = turnCardOf(thread.items.find((x) => x.seq === s)!); return c ? [turnFoldBrief(c)] : []; })}
                    open={unfold.has(m.seq)}
                    onToggle={() => setUnfold((u) => (u.has(m.seq) ? new Set([...u].filter((x) => x !== m.seq)) : new Set([...u, m.seq])))}
                  />
                )}
                <MessageItem
                  m={m}
                  mine={mine}
                  role={role}
                  owner={owner}
                  act={act}
                  selecting={selected !== null}
                  selected={Boolean(selected?.has(m.seq))}
                  head={head}
                  name={(m.source.type === CTX_SOURCE_TYPE && bots?.find((b) => b.id === m.source.id)?.name) || faces.name(m)}
                  tag={agentTag(m.source, meta?.agents, listeningNames, bots)}
                  picks={picks}
                />
                {made && !m.deleted && <TodoChips rows={made} all={allTodos} mine={mine} open={openTodo} />}
              </Fragment>
            );
          })}
          {pending.map((p) => (
            <PendingItem key={p.cid} p={p} onRetry={() => chats.outbox.retry(p.cid)} onDiscard={() => chats.outbox.discard(p.cid)} />
          ))}
      </ChatScroll>
      </ChatImages.Provider>
      <ChatAgentRail items={agentRail} />
      <ChatStatusLine>{typingLine(typing, Date.now(), true)}</ChatStatusLine>
      {!selected && <ChatApprovals tasks={waiting} pending={snap.pending} notice={snap.notice} onOption={answer} />}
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
        />
      )}
      {talk && <AgentChat channel={channel} bot={talk} name={talk.name} onClose={() => setTalk(null)} />}
      {todoDetail}
      {answerDialog}
      {connect && who && <AgentConnect channel={channel} onClose={() => setConnect(false)} canPoll={who.accountOwner} />}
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
