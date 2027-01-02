import { Button } from "@hx/ui/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Textarea } from "@hx/ui/ui/textarea";
import { AtSign, Plus, RotateCcw, SendHorizontal, X } from "lucide-react";
import { useRef, useState, type KeyboardEvent, type ReactNode, type Ref, type UIEvent } from "react";
import { tagRanges } from "../chat/quote-mention";
import type { RowAction } from "./ChatRow";
import { useChatLook } from "../../core/appearance";
import { CHAT_COLUMN, pendingSide } from "./model";
import { hxRegion } from "../../core/constants";
import { draftChanged } from "../../core/drafts";

/** 草稿存本地 (刷新, 版本更新不丢), key 为空串时只在内存。 */
export function useDraft(key: string): [string, (v: string) => void] {
  const [text, setText] = useState(() => (key ? (localStorage.getItem(key) ?? "") : ""));
  const set = (v: string) => {
    setText(v);
    if (!key) return;
    const had = Boolean(localStorage.getItem(key));
    if (v) localStorage.setItem(key, v);
    else localStorage.removeItem(key);
    // 会话行的 [草稿] 只看有没有; 正在输入的那个会话不标, 离开时整行会重画
    if (had !== Boolean(v)) draftChanged();
  };
  return [text, set];
}

type Props = {
  value: string;
  onValueChange: (v: string) => void;
  onSend: () => void;
  // 引用条: 有内容时显示在输入卡顶部, 带取消
  quote?: ReactNode;
  onClearQuote?: () => void;
  placeholder?: string;
  inputRef?: Ref<HTMLTextAreaElement>;
  // 先于默认按键处理 (回车发送, Esc 取消引用); 返回 true 表示已处理 (如 @ 候选的上下键)
  onKeyDown?: (e: KeyboardEvent<HTMLTextAreaElement>) => boolean | void;
  onBlur?: () => void;
  // 浮在输入卡上方的层 (@ 候选)
  overlay?: ReactNode;
  // 替换发送键 (云 Agent 运行中输入框空时的停止键)
  action?: ReactNode;
  // 输入卡底部的一排 (云 Agent 的工作区授权)
  toolbar?: ReactNode;
  // + 向上弹出的竖排 "更多" 菜单 (同安卓 ChatComposer extras); 空时不画 +
  extras?: RowAction[];
  // 有值时画 @ 键 (群聊)
  onMention?: () => void;
  // 输入框里的 @ 实体 (#661): 这些 "@名字" 整段垫一层高亮, 看起来是一个整体
  marks?: readonly string[];
  // 光标或选区变了 (@ 实体: 光标不落进实体中间)
  onSelect?: () => void;
  // 输入框左侧的范围标 (议题里是 "发到议题", #832)
  scope?: ReactNode;
  // 输入卡顶部的待发附件 (粘贴进来的图, #1312); 有附件时文字空也能发
  attachments?: ReactNode;
  ready?: boolean;
};

/** 切点 ui.chat.composer.mention (#661): 垫在输入框文字下面的一层, 只画 @ 实体的底色 (文字本身仍是输入框画的), 随输入框滚动。 */
function MarkLayer({ value, marks, top }: { value: string; marks: readonly string[]; top: number }) {
  const ranges = tagRanges(value, marks);
  if (!ranges.length) return null;
  const parts: ReactNode[] = [];
  let at = 0;
  for (const r of ranges) {
    parts.push(value.slice(at, r.start), <mark key={r.start} className="rounded bg-brand/18 text-transparent ring-1 ring-brand/30" data-mention-chip={r.tag}>{r.tag}</mark>);
    at = r.end;
  }
  parts.push(value.slice(at), "\u200b");
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden px-2 py-2 text-base text-transparent md:text-sm">
      <div className="whitespace-pre-wrap break-words" style={{ transform: `translateY(${-top}px)` }}>{parts}</div>
    </div>
  );
}

const ROUND_KEY = "size-8 rounded-full bg-foreground/8 text-muted-foreground hover:bg-foreground/14 hover:text-foreground";

/**
 * 聊天输入区 (照安卓 ChatComposer.kt 的琉璃浮动输入卡): 圆角卡片浮在消息区底部, 聚焦时主色微光; 左边圆形 + (弹出竖排更多菜单) 与 @,
 * 中间多行输入 (Enter 发送, Shift+Enter 换行, Esc 取消引用), 右边圆形发送键; 引用条在卡内顶部。群聊与云 Agent 对话共用。
 */
export function ChatInput({ value, onValueChange, onSend, quote, onClearQuote, placeholder, inputRef, onKeyDown, onBlur, overlay, action, toolbar, extras, onMention, marks, onSelect, scope, attachments, ready }: Props) {
  const [more, setMore] = useState(false);
  const [top, setTop] = useState(0);
  const lastTop = useRef(0);
  const onScroll = (e: UIEvent<HTMLTextAreaElement>) => {
    const t = e.currentTarget.scrollTop;
    if (t !== lastTop.current) setTop((lastTop.current = t));
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (onKeyDown?.(e)) return;
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      onSend();
    }
    if (e.key === "Escape" && quote) {
      e.stopPropagation();
      onClearQuote?.();
    }
  };
  return (
    <div className="px-5 pb-4 pt-1">
      <div className={`relative ${CHAT_COLUMN}`}>
        {overlay}
        <div className="aioa-composer flex flex-col rounded-2xl bg-card/85 backdrop-blur-xl" {...hxRegion("composer")}>
          {quote && (
            <div className="mx-3 mt-2.5 flex items-center gap-2 text-xs text-muted-foreground">
              <span aria-hidden className="h-7 w-0.5 shrink-0 rounded-full bg-[var(--chat-accent)]" />
              <span className="min-w-0 flex-1 truncate">{quote}</span>
              <Button size="icon-xs" variant="ghost" className="rounded-full" aria-label="取消引用" onClick={onClearQuote}>
                <X />
              </Button>
            </div>
          )}
          {attachments}
          <div className="flex items-end gap-1 py-1.5 pl-2 pr-2">
            {extras && extras.length > 0 && (
              <DropdownMenu open={more} onOpenChange={setMore}>
                <DropdownMenuTrigger asChild>
                  <Button size="icon" variant="ghost" aria-label="更多" title="更多" className={`${ROUND_KEY} mb-0.5 shrink-0 ${more ? "bg-foreground/16 text-foreground" : ""}`}>
                    <Plus className={`transition-transform duration-200 ${more ? "rotate-45" : ""}`} />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent side="top" align="start" sideOffset={10} className="min-w-44 rounded-xl p-1.5">
                  {extras.map((a) => (
                    <DropdownMenuItem key={a.id} variant={a.destructive ? "destructive" : undefined} onSelect={a.run} className="gap-2.5 rounded-lg py-2">
                      {a.icon}
                      {a.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {onMention && (
              <Button size="icon" variant="ghost" aria-label="提及" title="@ 提及" className={`${ROUND_KEY} mb-0.5 shrink-0`} onClick={onMention}>
                <AtSign />
              </Button>
            )}
            {scope && <span className="mb-1.5 shrink-0 self-end">{scope}</span>}
            <div className="relative min-w-0 flex-1">
              {marks && marks.length > 0 && <MarkLayer value={value} marks={marks} top={top} />}
              <Textarea
                ref={inputRef}
                rows={1}
                className="relative max-h-48 min-h-9 w-full resize-none border-0 bg-transparent px-2 py-2 shadow-none focus-visible:ring-0 dark:bg-transparent"
                placeholder={placeholder ?? "发消息 (Enter 发送, Shift+Enter 换行)"}
                value={value}
                onChange={(e) => onValueChange(e.target.value)}
                onBlur={onBlur}
                onKeyDown={onKey}
                onSelect={onSelect}
                onScroll={onScroll}
              />
            </div>
            {action ?? (
              <Button size="icon" aria-label="发送" title="发送 (Enter)" disabled={!value.trim() && !ready} onClick={onSend} className="aioa-send mb-0.5 size-8 shrink-0 rounded-full transition-transform active:scale-[0.86] active:-rotate-12 disabled:opacity-100">
                <SendHorizontal />
              </Button>
            )}
          </div>
          {toolbar && <div className="flex items-center gap-1 border-t border-border/60 px-2 py-1 empty:hidden">{toolbar}</div>}
        </div>
      </div>
    </div>
  );
}

/** 本地还没确认的消息: 发送中淡显, 失败时给重试与放弃。群聊发件箱与云 Agent 本地消息共用。 */
export function PendingBubble({ text, quote, failed, onRetry, onDiscard }: { text: string; quote?: string; failed: boolean; onRetry: () => void; onDiscard: () => void }) {
  const look = useChatLook();
  // Multica 排法正文不套气泡, 接在上一条的正文列下面
  const box = look === "qq" ? "aioa-msg-bubble max-w-[78%] px-3.5 py-2" : "aioa-msg-body max-w-full py-0.5";
  return (
    <div className={`mt-0.5 flex flex-col gap-1 ${pendingSide(look)}`} data-chat-look={look}>
      <div data-mine className={`${box} whitespace-pre-wrap break-words text-sm leading-relaxed ${failed ? "" : "opacity-60"}`}>
        {quote && <div className="aioa-msg-quote mb-1.5 truncate">{quote}</div>}
        {text}
      </div>
      {failed ? (
        <span className="flex items-center gap-2 text-xs text-destructive">
          发送失败
          <Button size="xs" variant="ghost" onClick={onRetry}>
            <RotateCcw />
            重试
          </Button>
          <Button size="xs" variant="ghost" onClick={onDiscard}>
            放弃
          </Button>
        </span>
      ) : (
        <span className="text-xs text-muted-foreground">发送中</span>
      )}
    </div>
  );
}
