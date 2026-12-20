import { Button } from "@hx/ui/ui/button";
import { Spin } from "@hx/ui/ui/spin";
import { CircleAlert, CircleCheck, MessageSquare, RotateCw, X } from "lucide-react";
import { chats, textOf, type Message } from "../../../core/chats";
import type { Pending } from "../../../core/outbox";
import { faces } from "../../../core/faces";

// 看板里发的话 (切点 ui.chat.composer.send 的 core:, #851 盲审): 输入框正上方一条, 在文档流里不叠在输入框上;
// 说的是真状态: 发送中 / 没发出去 (写原因, 给 重试 与 放弃) / 已发到聊天 (带刚发的这句与之后最多两条回复, 就地看 Agent 回了什么, "去聊天" 看全)
export const SEND_SENDING = "发送中";
export const SEND_FAILED = "没发出去";
export const SEND_OK = "已发到聊天";
export const SEND_SEE = "去聊天";
const REPLIES = 2;

type Props = { channel: string; since: number; me: string | undefined; pending: readonly Pending[]; onSee: () => void; onClose: () => void };

/** 最近一条自己在看板里发出的消息 (since 之后) 与它之后别人的回复。 */
export function sentAndReplies(items: readonly Message[], since: number, me: string | undefined): { mine: Message; replies: Message[] } | null {
  let at = -1;
  for (let i = items.length - 1; i >= 0; i--) {
    const m = items[i]!;
    if (me && m.by === me && m.ts >= since && !m.deleted) {
      at = i;
      break;
    }
  }
  if (at < 0) return null;
  const replies = items.slice(at + 1).filter((m) => m.by !== me && !m.deleted && textOf(m).trim()).slice(0, REPLIES);
  return { mine: items[at]!, replies };
}

const line = (t: string) => t.split("\n")[0] ?? "";

export function FeedSendStrip({ channel, since, me, pending, onSee, onClose }: Props) {
  const items = chats.thread(channel)?.items ?? [];
  const done = sentAndReplies(items, since, me);
  if (!pending.length && !done) return null;
  return (
    <div className="mx-3 mb-1.5 flex flex-col gap-1 rounded-lg border border-border bg-card px-3 py-2 text-sm" role="status" data-feed-send={pending.some((p) => p.failed) ? "failed" : pending.length ? "sending" : "sent"}>
      {pending.map((p) =>
        p.failed ? (
          <div key={p.cid} className="flex items-center gap-2 text-sem-danger [&_svg]:size-4 [&_svg]:shrink-0">
            <CircleAlert />
            <span className="shrink-0 font-medium">{SEND_FAILED}</span>
            <span className="min-w-0 flex-1 truncate text-foreground">{line(p.text)}</span>
            {p.error && <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">{p.error}</span>}
            <Button size="xs" variant="outline" onClick={() => chats.outbox.retry(p.cid)}>
              <RotateCw />
              重试
            </Button>
            <Button size="xs" variant="ghost" onClick={() => chats.outbox.discard(p.cid)}>
              放弃
            </Button>
          </div>
        ) : (
          <div key={p.cid} className="flex items-center gap-2 text-muted-foreground">
            <Spin size="sm" />
            <span className="shrink-0">{SEND_SENDING}</span>
            <span className="min-w-0 flex-1 truncate text-foreground">{line(p.text)}</span>
          </div>
        ),
      )}
      {done && !pending.length && (
        <>
          <div className="flex items-center gap-2 [&_svg]:size-4 [&_svg]:shrink-0">
            <CircleCheck className="text-sem-success" />
            <span className="shrink-0 text-muted-foreground">{SEND_OK}</span>
            <span className="min-w-0 flex-1 truncate text-foreground">{line(textOf(done.mine))}</span>
            <Button size="xs" variant="ghost" onClick={onSee}>
              <MessageSquare />
              {SEND_SEE}
            </Button>
            <Button size="icon-xs" variant="ghost" aria-label="关掉" onClick={onClose}>
              <X />
            </Button>
          </div>
          {done.replies.map((m) => (
            <p key={m.id} className="flex min-w-0 gap-1.5 pl-6 text-[13px]">
              <span className="shrink-0 font-medium text-foreground">{faces.name(m)}:</span>
              <span className="min-w-0 truncate text-muted-foreground">{line(textOf(m))}</span>
            </p>
          ))}
        </>
      )}
    </div>
  );
}
