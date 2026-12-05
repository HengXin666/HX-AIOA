import { CTX_MENTION_PREFIX, PATH_EVENT_BY_SEQ, QUERY_MODE } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Bot, CheckSquare, Copy, HardDrive, CornerUpLeft, Forward, ArrowUpRight, Star, Trash2, Undo2 } from "lucide-react";
import { memo } from "react";
import { toast } from "sonner";
import { api, fill } from "../core/auth";
import { mentionsMe, textOf, type Message } from "../core/chats";
import { saveFile } from "../core/drive";
import { favorite } from "../core/msg-actions";
import { fullTime, useChatTimeAbsolute } from "../core/plugin-ext";
import { EXTERNAL } from "../core/constants";
import { openTarget } from "../core/nav";
import type { Pending } from "../core/outbox";
import { shortTime } from "./ChatList";
import { CTX_TAG } from "./chat/bot-presence";
import { NoticeActs } from "./chat/NoticeActs";
import { SenderAvatar } from "./chat/SenderCard";
import { BundleCard, FileView, HtmlCard, richText } from "./MessageParts";
import { ChatRow, PendingBubble, type RowAction } from "./chat-view";

export type MessageActions = {
  onReply: (m: Message) => void;
  onForward: (m: Message) => void;
  // 进入多选并选中这一条; 多选中点消息切换选中
  onSelect: (m: Message) => void;
};
// head: 同一发送者连续几条里的第一条, 才画头像与名字; face: 发送者头像 id
type Props = { m: Message; mine: boolean; owner: boolean; act: MessageActions; selecting: boolean; selected: boolean; head: boolean; face?: string; name: string };

async function remove(m: Message, mode: "recall" | "delete"): Promise<void> {
  try {
    await api(`${fill(PATH_EVENT_BY_SEQ, String(m.seq))}?${QUERY_MODE}=${mode}`, { method: "DELETE" });
  } catch (e) {
    toast.error(e instanceof Error ? e.message : String(e));
  }
}

const star = (m: Message) =>
  void favorite(m.seq)
    .then(() => toast.success("已收藏"))
    .catch((e: Error) => toast.error(e.message));

function jump(seq: number): void {
  const el = document.getElementById(`m-${seq}`);
  if (!el) return void toast("原消息不在已加载的记录里");
  el.scrollIntoView({ block: "center" });
}

export const MessageItem = memo(function MessageItem({ m, mine, owner, act, selecting, selected, head, face, name }: Props) {
  // 聊天呈现插件 (core.chat.renderer) 的绝对时间开关
  const absolute = useChatTimeAbsolute();
  if (m.deleted) {
    return <p className="text-center text-xs text-muted-foreground">{m.deleted.mode === "recall" ? `${mine ? "你" : m.source.name}撤回了一条消息` : "消息已删除"}</p>;
  }
  const d = m.kind === "event" ? m.data : undefined;
  const html = d?.html ?? (m.kind === "report" ? m.data.html : undefined);
  const hit = !mine && mentionsMe(m);
  const bot = m.source.id.startsWith(CTX_MENTION_PREFIX);
  const text = textOf(m);
  const copy = () => void navigator.clipboard.writeText(text).then(() => toast.success("已复制"));
  // 操作: 快捷条 (回复, 复制, 转发, 收藏) 与菜单 (复制, 转发, 存到网盘, 收藏, 回复, 多选, 撤回, 删除) 的顺序与安卓一致
  const reply: RowAction = { id: "reply", label: "回复", icon: <CornerUpLeft />, run: () => act.onReply(m) };
  const copyA: RowAction = { id: "copy", label: "复制", icon: <Copy />, run: copy };
  const fwd: RowAction = { id: "fwd", label: "转发", icon: <Forward />, run: () => act.onForward(m) };
  const starA: RowAction = { id: "star", label: "收藏", icon: <Star />, run: () => star(m) };
  const menu: RowAction[] = [
    copyA,
    fwd,
    ...(owner && d?.file
      ? [{ id: "drive", label: "存到网盘", icon: <HardDrive />, run: () => void saveFile(d.file!).then((dir) => toast.success(`已存到网盘 ${dir}`), (e: Error) => toast.error(e.message)) }]
      : []),
    ...(owner ? [starA] : []),
    reply,
    { id: "select", label: "多选", icon: <CheckSquare />, run: () => act.onSelect(m) },
    ...(mine ? [{ id: "recall", label: "撤回", icon: <Undo2 />, run: () => void remove(m, "recall") }] : []),
    ...(owner ? [{ id: "delete", label: "删除", icon: <Trash2 />, run: () => void remove(m, "delete"), destructive: true }] : []),
  ];
  const quick = [reply, copyA, fwd, ...(owner ? [starA] : [])];
  return (
    <ChatRow
      id={`m-${m.seq}`}
      mine={mine}
      head={head}
      avatar={<SenderAvatar m={m} mine={mine} face={face} name={name} />}
      meta={
        <>
          {mine ? "" : name}
          {/* 外接机器人 (#266) 的回帖: 名字是服务端给的 "颁发者的令牌名", 后面标一个外接 */}
          {bot && (
            <Badge variant="secondary" className="ml-1 align-middle">
              <Bot />
              {CTX_TAG}
            </Badge>
          )}
          {mine ? "" : " · "}
          {absolute ? fullTime(m.ts) : shortTime(m.ts)}
        </>
      }
      quote={
        m.reply && (
          <button type="button" onClick={() => jump(m.reply!.seq)} className="max-w-[85%] truncate border-l-2 border-border pl-2 text-left text-xs text-muted-foreground hover:text-foreground">
            {m.reply.src}: {m.reply.text}
          </button>
        )
      }
      hit={hit}
      after={
        <>
          {d?.file && <FileView file={d.file} />}
          {d?.bundle && <BundleCard b={d.bundle} via={[m.seq]} />}
          {html && <HtmlCard html={html} />}
        </>
      }
      quick={quick}
      menu={menu}
      selecting={selecting}
      selected={selected}
      onToggle={() => act.onSelect(m)}
    >
      {m.fwd && (
        <span className="mb-1 flex items-center gap-1 text-xs opacity-70">
          <Forward className="size-3" />
          转发自 {m.fwd.src}
        </span>
      )}
      {richText(text)}
      {d?.url && !d.open && (
        <a href={d.url} {...EXTERNAL} className="mt-1 block truncate text-xs underline">
          {d.url}
        </a>
      )}
      {/* 跳转目标 (core/nav.ts): 通知点开直达, 如云 Agent 的那个会话 */}
      {d?.open && (
        <Button size="xs" variant="outline" className="mt-1.5 flex" onClick={() => openTarget(d.open!)}>
          <ArrowUpRight />
          打开
        </Button>
      )}
      <NoticeActs actions={m.actions} />
    </ChatRow>
  );
});

// 本地还没确认的消息: 发送中淡显, 失败时给重试与放弃
export function PendingItem({ p, onRetry, onDiscard }: { p: Pending; onRetry: () => void; onDiscard: () => void }) {
  return <PendingBubble text={p.text} quote={p.reply ? textOf(p.reply).split("\n")[0] : undefined} failed={p.failed} onRetry={onRetry} onDiscard={onDiscard} />;
}
