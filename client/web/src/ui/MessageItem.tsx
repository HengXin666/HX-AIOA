import { useChatInfoLook } from "./chat/ui25810/look";
import { flowConfirmOf, navHref, parseMsgCard, parseProgressCard, type RoomRole } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { CheckSquare, Copy, Ellipsis, HardDrive, CornerUpLeft, Forward, ArrowUpRight, MessageSquareReply, SmilePlus, Sparkles, Star, Trash2, Undo2 } from "lucide-react";
import { memo, useState, type ReactNode } from "react";
import { kitCopy, kitToast } from "./kit/feedback";
import { mentionsMe, textOf, type Message } from "../core/chats";
import { saveFile } from "../core/drive";
import { favorite, forward, removeOnServer } from "../core/msg-actions";
import { fullTime, useChatTimeAbsolute } from "../core/plugin-ext";
import { useChatLook } from "../core/appearance";
import { EXTERNAL, FILE_TEXT_PREFIX } from "../core/constants";
import { NavLink } from "../app/nav-link";
import type { Pending } from "../core/outbox";
import { shortTime } from "./ChatList";
import { NoticeActs } from "./chat/NoticeActs";
import { SenderAvatar } from "./chat/SenderCard";
import { MentionNames, MessageText } from "./chat/MessageText";
import { agentMentions, MentionDeliveryLine } from "./chat/MentionDelivery";
import { KbRefLine } from "./chat/KbRefs";
import { useMentionNames } from "./chat/Mentions";
import { PendingFile } from "./chat/PendingFile";
import { FlowConfirmCardView } from "./chat/FlowConfirmCard";
import { ProgressCardView } from "./chat/ProgressCard";
import { msgPerms } from "./chat/msg-perms";
import { MsgCardView } from "./chat/MsgCard";
import { RunStatus } from "./chat/RunBlock";
import { ReactionBar } from "./chat/Reactions";
import { placeOfMsg, revealMsg } from "./chat/reveal";
import { BundleCard, FileView, HtmlCard } from "./MessageParts";
import { ChatRow, PendingBubble, type RowAction } from "./chat-view";
import { topicKind, topicOf } from "../core/topic-model";
import { topicOpenerMsg } from "./chat/topic/parts";
import { TopicCard } from "./chat/topic/TopicCard";
import { TopicNewIcon, TopicPutIcon } from "./kit";

export type MessageActions = {
  onReply: (m: Message) => void;
  onForward: (m: Message) => void;
  // 进入多选并选中这一条; 多选中点消息切换选中
  onSelect: (m: Message) => void;
  // 删除先确认 (管理员删所有人的, 其他人只删本机)
  onDelete: (m: Message) => void;
  // 议题 (#832, 切点 ui.chat.topic.menu): 拉出议题 (进选择态, 起点在这条), 放进议题… (加进已有议题的引用); 不给就没有这两项
  onPull?: (m: Message) => void;
  onPutInto?: (m: Message) => void;
};
// 进行中的回合卡 (#22166) 还没有 seq: 引用, 转发, 多选, 删除要等它落定成消息
const NOOP = () => undefined;
export const LIVE_ACT: MessageActions = { onReply: NOOP, onForward: NOOP, onSelect: NOOP, onDelete: NOOP };
// head: 同一发送者连续几条里的第一条, 才画头像与名字; tag: Agent 身份标 (agent-kinds.agentTag)
// role: 我在本群的身份; owner: 主账号。能做哪些操作由 chat/msg-perms.ts 算
// picks: 可以收录到的日报 / 周报群 (精选, 对照安卓 GroupHandler.actions)
export type PickTarget = { channel: string; title: string };
// folded: 议题卡底下折着的、开议题时从群流收进去的消息 (#832); ask: 收进这张回合卡卡顶的那条 (#28146, 群流不再单画)
// card: 群流 一件事一张卡 (#2340) 时挂在这条 @ 下面的卡, 取代投递状态行, 引用收成一行
type Props = { m: Message; mine: boolean; role?: RoomRole; owner: boolean; act: MessageActions; selecting: boolean; selected: boolean; head: boolean; name: string; tag?: string; picks: readonly PickTarget[]; folded?: readonly Message[]; dim?: boolean; ask?: Message; card?: ReactNode };

const recall = (m: Message) => void removeOnServer(m, "recall").catch((e: Error) => kitToast.error(e.message));

const star = (m: Message) =>
  void favorite(m.seq)
    .then(() => kitToast.success("已收藏"))
    .catch((e: Error) => kitToast.error(e.message));

const pick = (m: Message, t: PickTarget) => (forward([m], t.channel) ? kitToast.success(`已收录到 ${t.title}`) : kitToast.error("没连上, 稍后再试"));

// 点引用 (#2118, 切点 ui.chat.message.reveal): 收在桥接线程里先展开那串 (#861); 没加载就往前取, 在议题或别的群就换过去; 带引用快照的 id, 原消息换了新 seq 也找得到 (#2143)
const jump = (m: Message, seq: number, id?: string): void => void revealMsg(placeOfMsg(m), seq, id);

const NO_FOLD: readonly Message[] = [];
export const ASK_FOLDED = "收进回合卡";

/** 卡顶的那句 (#28146, 切点 ui.chat.message.fold-into-card): 只 @ 这个 Agent 的那条不再单独一行, 发言人与整句画在回合卡顶。 */
function AskQuote({ m }: { m: Message }) {
  const names = useMentionNames(m.channel ?? "", m.mentions);
  return (
    <div className="flex w-full min-w-0 flex-col gap-0.5 text-left" data-ask={m.seq}>
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="truncate font-medium">{m.source.name}</span>
        <span className="opacity-60">{shortTime(m.ts)}</span>
        <Badge variant="secondary">{ASK_FOLDED}</Badge>
      </span>
      <MessageText text={textOf(m)} names={names} />
    </div>
  );
}

export const MessageItem = memo(function MessageItem({ m, mine, role, owner, act, selecting, selected, head, name, tag, picks, folded = NO_FOLD, dim, ask, card: oneCard }: Props) {
  // 聊天呈现插件 (core.chat.renderer) 的绝对时间开关
  const absolute = useChatTimeAbsolute();
  // 消息行排法 (外观 → 聊天样式): Multica 排法自己的也写名字, 引用收成一行 "回复 谁: 原文"
  const flat = useChatLook() !== "qq";
  // @ 按 mentions 对应的名字整段高亮 (#661), 自己发的 @ 了外接 Agent 时下面给投递状态
  const mentionNames = useMentionNames(m.channel ?? "", m.mentions);
  // 贴表情那一排开着没 (#999 片2)
  const [picking, setPicking] = useState(false);
  const delivery = !oneCard && mine && !m.deleted && m.channel && agentMentions(m.mentions).length > 0;
  if (m.deleted) {
    return <p className="text-center text-xs text-muted-foreground">{m.deleted.mode === "recall" ? `${mine ? "你" : m.source.name}撤回了一条消息` : "消息已删除"}</p>;
  }
  const d = m.kind === "event" ? m.data : undefined;
  // 系统提示行 (#894 额度预警与同组切换): 同撤回那行, 居中灰字, 不画头像与气泡
  if (d?.systemLine) return <p className="text-center text-xs text-muted-foreground">{d.title}</p>;
  const html = d?.html ?? (m.kind === "report" ? m.data.html : undefined);
  const hit = !mine && mentionsMe(m);
  const can = msgPerms({ seq: m.seq, ts: m.ts, mine, hasFile: Boolean(d?.file), role, accountOwner: owner, now: Date.now() });
  const text = textOf(m);
  // 只有附件 (正文是 "[文件] 名字", 同安卓 GroupBody): 不画气泡, 直接放图片或文件卡
  const fileOnly = Boolean(d?.file) && text.startsWith(FILE_TEXT_PREFIX) && !m.fwd;
  // 派活进度卡 (#636): 卡片顶替那一行文字, 同只有附件的消息不画气泡
  const progress = d?.progress ? parseProgressCard(d.progress) : null;
  // 工作流等我确认的卡 (#819): 卡上 继续 / 停止, 不画气泡
  const asked = d?.flow ? flowConfirmOf(d.flow) : null;
  // 聚合卡片 (#685): 气泡里首行是标题 (谁回复了什么), 下面按顺序画整轮内容, 正文不再重复一遍
  const parsed = d?.card ? parseMsgCard(d.card) : null;
  const card = parsed && typeof parsed === "object" ? parsed : null;
  // 桥接回合 (#687, #15364): 回的话照普通发言画进气泡, 不再写标题行
  const turn = !!card?.face;
  // 议题卡与结论卡 (#832): 画成卡, 不画气泡; 头部写 "开了议题" / "结了议题"; 已结的卡 (#1086 群流只留它) 写 "开的议题已结", 名字仍是开议题的人
  const tk = topicKind(m);
  // #25810: 卡上已有状态 (已结 / 进行中), 名字后不再写 "开的议题已结" 这类话, 只留名字与时间; now 版式照旧
  const infoLook = useChatInfoLook();
  const topic = tk ? topicOf(m) : undefined;
  const opener = tk === "card" ? topicOpenerMsg(m, topic) : null;
  const shown = opener?.source.name ?? name;
  const copy = () => void kitCopy(text);
  // 操作 (规则 4, docs/design/ui-spec/message-pages.md 第 8 节, 与安卓同一张表): 回复, 复制, 转发, 收藏, 多选, 撤回, 删除, 更多 (精选, 存到网盘; Web 另有贴表情与议题);
  // 条件不满足的项不出 (msgPerms), 其余顺序不变; 悬停快捷条只有 回复 / 转发, ⋯ 打开整张菜单
  const reply: RowAction = { id: "reply", label: "回复", icon: <MessageSquareReply />, run: () => act.onReply(m) };
  const fwd: RowAction = { id: "fwd", label: "转发", icon: <Forward />, run: () => act.onForward(m) };
  // 表情反应 (#999 片2): 在 更多 里, 点了在消息下面展开一排常用表情
  const more: RowAction[] = [
    ...picks.map((t) => ({ id: `pick:${t.channel}`, label: picks.length === 1 ? "精选" : `精选到 ${t.title}`, icon: <Sparkles />, run: () => pick(m, t) })),
    ...(can.drive && d?.file
      ? [{ id: "drive", label: "存到网盘", icon: <HardDrive />, run: () => void saveFile(d.file!).then((dir) => kitToast.success(`已存到网盘 ${dir}`), (e: Error) => kitToast.error(e.message)) }]
      : []),
    { id: "react", label: "贴表情", icon: <SmilePlus />, run: () => setPicking(true) },
    ...(!tk && act.onPull ? [{ id: "topic-pull", label: "拉出议题", icon: <TopicNewIcon />, run: () => act.onPull!(m) }] : []),
    ...(!tk && act.onPutInto ? [{ id: "topic-put", label: "放进议题…", icon: <TopicPutIcon />, run: () => act.onPutInto!(m) }] : []),
  ];
  const menu: RowAction[] = [
    reply,
    { id: "copy", label: "复制", icon: <Copy />, run: copy },
    fwd,
    ...(can.favorite ? [{ id: "star", label: "收藏", icon: <Star />, run: () => star(m) }] : []),
    { id: "select", label: "多选", icon: <CheckSquare />, run: () => act.onSelect(m) },
    ...(can.recall ? [{ id: "recall", label: "撤回", icon: <Undo2 />, run: () => recall(m) }] : []),
    { id: "delete", label: "删除", icon: <Trash2 />, run: () => act.onDelete(m), destructive: true },
    { id: "more", label: "更多", icon: <Ellipsis />, run: () => undefined, items: more },
  ];
  const quick = [reply, fwd];
  // 引用块: 都在气泡里; 桥接回合只留发起人 (回的那句就在上面一条); 那句收进卡顶时 (#28146) 整句画在这里
  const quote = turn && ask ? (
    <AskQuote m={ask} />
  ) : m.reply && (
    <button type="button" onClick={() => jump(m, m.reply!.seq, m.reply!.id)} className="flex w-full min-w-0 flex-col text-left opacity-90 hover:opacity-100">
      {oneCard ? (
        // 一件事一张卡 (#2340): 引用只留一行 "回复 谁: 原文", 不再整段重抄对方的话
        <span className="line-clamp-1 min-w-0 break-all opacity-90" data-quote-line="">回复 {m.reply.src}: {m.reply.text}</span>
      ) : turn || flat ? (
        <span className="flex min-w-0 items-center gap-1">
          <CornerUpLeft className="size-3 shrink-0" />
          <span className="truncate">
            回复 {m.reply.src}
            {!turn && `: ${m.reply.text}`}
          </span>
        </span>
      ) : (
        <>
          <span className="truncate font-medium">{m.reply.src}</span>
          <span className="line-clamp-2 opacity-80">{m.reply.text}</span>
        </>
      )}
    </button>
  );
  return (
    <ChatRow
      id={`m-${m.seq}`}
      mine={mine}
      head={head}
      avatar={<SenderAvatar m={opener ?? m} mine={mine} name={shown} />}
      meta={
        <>
          {(flat || !mine) && <span className="aioa-msg-name">{shown}</span>}
          {/* 两种 Agent 各标各的 (#399): 云 Agent / 本地 Agent · 谁的 (本地 Agent 的名字是服务端给的 "颁发者的令牌名") */}
          {tag && (
            <Badge variant="secondary">
              {tag}
            </Badge>
          )}
          {tk && infoLook === "now" && <span>{tk === "end" ? "结了议题" : topic?.status === "open" ? "开了议题" : "开的议题已结"}</span>}
          <span title={flat ? fullTime(m.ts) : undefined}>{absolute ? fullTime(m.ts) : shortTime(m.ts)}</span>
          {/* 回合块的状态在名字行 (切点 ui.chat.turn.run): 工作中 · 1 分 5 秒 / 等你批准 / 已完成 · 用时 */}
          {turn && <RunStatus card={card} />}
        </>
      }
      quote={quote}
      hit={hit}
      bare={fileOnly || !!progress || !!asked || !!topic}
      dim={dim}
      after={
        <>
          {d?.file && !fileOnly && <FileView file={d.file} />}
          {d?.bundle && <BundleCard b={d.bundle} via={[m.seq]} />}
          {html && <HtmlCard html={html} />}
          {d?.kb && <KbRefLine refs={d.kb} />}
          {delivery && <MentionDeliveryLine channel={m.channel!} seq={m.seq} text={text} />}
          {oneCard}
          <ReactionBar seq={m.seq} own={(m as { reactions?: unknown }).reactions} mine={mine} picking={picking} onPicked={() => setPicking(false)} />
        </>
      }
      quick={quick}
      menu={menu}
      plain={false}
      selecting={selecting}
      selected={selected}
      onToggle={() => act.onSelect(m)}
      // 切点 ui.chat.message.swipe 的 core (#689): 左滑 = 回复这条, @ 由引用即 @ 带上
      onSwipe={reply.run}
    >
      {fileOnly && d?.file && <FileView file={d.file} />}
      {m.fwd && (
        <span className="mb-1 flex items-center gap-1 text-xs opacity-70">
          <Forward className="size-3" />
          转发自 {m.fwd.src}
        </span>
      )}
      {topic && tk ? <TopicCard m={m} topic={topic} kind={tk} folded={folded} /> : progress ? <ProgressCardView card={progress} /> : asked ? <FlowConfirmCardView run={asked.run} confirm={asked.confirm} /> : !fileOnly && !turn && <MessageText text={card ? d!.title : text} names={mentionNames} />}
      {card && (
        <MentionNames.Provider value={mentionNames}>
          <MsgCardView card={card} {...(m.channel ? { channel: m.channel } : {})} seq={m.seq} />
        </MentionNames.Provider>
      )}
      {d?.url && !d.open && (
        <a href={d.url} {...EXTERNAL} className="mt-1 block truncate text-xs underline">
          {d.url}
        </a>
      )}
      {/* 跳转目标 (core/nav.ts): 通知点开直达, 如云 Agent 的那个会话 */}
      {d?.open && navHref(d.open) && (
        <Button asChild size="xs" variant="outline" className="mt-1.5 flex w-fit">
          <NavLink href={navHref(d.open)} newTab={d.open.to === "url"}>
            <ArrowUpRight />
            打开
          </NavLink>
        </Button>
      )}
      <NoticeActs actions={m.actions} />
    </ChatRow>
  );
});

// 本地还没确认的消息: 发送中淡显, 失败时给重试与放弃; 带附件的显示上传进度, 可取消
export function PendingItem({ p, onRetry, onDiscard }: { p: Pending; onRetry: () => void; onDiscard: () => void }) {
  if (p.upload) return <PendingFile p={p} onRetry={onRetry} onDiscard={onDiscard} />;
  return <PendingBubble text={p.text} quote={p.reply ? textOf(p.reply).split("\n")[0] : undefined} failed={p.failed} onRetry={onRetry} onDiscard={onDiscard} />;
}
