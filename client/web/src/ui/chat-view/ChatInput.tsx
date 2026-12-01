import { Button } from "@hx/ui/ui/button";
import { Textarea } from "@hx/ui/ui/textarea";
import { RotateCcw, SendHorizontal, X } from "lucide-react";
import { useState, type KeyboardEvent, type ReactNode, type Ref } from "react";

/** 草稿存本地 (刷新, 版本更新不丢), key 为空串时只在内存。 */
export function useDraft(key: string): [string, (v: string) => void] {
  const [text, setText] = useState(() => (key ? (localStorage.getItem(key) ?? "") : ""));
  const set = (v: string) => {
    setText(v);
    if (!key) return;
    if (v) localStorage.setItem(key, v);
    else localStorage.removeItem(key);
  };
  return [text, set];
}

type Props = {
  value: string;
  onValueChange: (v: string) => void;
  onSend: () => void;
  // 引用条: 有内容时显示在输入框上方, 带取消
  quote?: ReactNode;
  onClearQuote?: () => void;
  placeholder?: string;
  inputRef?: Ref<HTMLTextAreaElement>;
  // 先于默认按键处理 (回车发送, Esc 取消引用); 返回 true 表示已处理 (如 @ 候选的上下键)
  onKeyDown?: (e: KeyboardEvent<HTMLTextAreaElement>) => boolean | void;
  onBlur?: () => void;
  // 浮在输入框上方的层 (@ 候选)
  overlay?: ReactNode;
  // 替换发送键 (云 Agent 运行中输入框空时的停止键)
  action?: ReactNode;
  // 输入框下方的一排 (云 Agent 的本机工作区)
  toolbar?: ReactNode;
};

/** 聊天输入框: 引用条, 多行输入 (Enter 发送, Shift+Enter 换行, Esc 取消引用), 发送键。群聊与云 Agent 对话共用。 */
export function ChatInput({ value, onValueChange, onSend, quote, onClearQuote, placeholder, inputRef, onKeyDown, onBlur, overlay, action, toolbar }: Props) {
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
    <div className="safe-bottom border-t border-border p-3">
      <div className="mx-auto flex max-w-3xl flex-col gap-2">
        {quote && (
          <div className="flex items-center gap-2 rounded-lg bg-muted px-3 py-1.5 text-xs text-muted-foreground">
            <span className="min-w-0 flex-1 truncate">{quote}</span>
            <Button size="icon-xs" variant="ghost" aria-label="取消引用" onClick={onClearQuote}>
              <X />
            </Button>
          </div>
        )}
        <div className="relative flex items-end gap-2">
          {overlay}
          <Textarea
            ref={inputRef}
            rows={1}
            className="max-h-40 min-h-10 resize-none"
            placeholder={placeholder ?? "发消息 (Enter 发送, Shift+Enter 换行)"}
            value={value}
            onChange={(e) => onValueChange(e.target.value)}
            onBlur={onBlur}
            onKeyDown={onKey}
          />
          {action ?? (
            <Button size="icon" aria-label="发送" disabled={!value.trim()} onClick={onSend}>
              <SendHorizontal />
            </Button>
          )}
        </div>
        {toolbar}
      </div>
    </div>
  );
}

/** 本地还没确认的消息: 发送中淡显, 失败时给重试与放弃。群聊发件箱与云 Agent 本地消息共用。 */
export function PendingBubble({ text, quote, failed, onRetry, onDiscard }: { text: string; quote?: string; failed: boolean; onRetry: () => void; onDiscard: () => void }) {
  return (
    <div className="flex flex-col items-end gap-1 pr-10">
      {quote && <span className="max-w-[85%] truncate border-l-2 border-border pl-2 text-xs text-muted-foreground">{quote}</span>}
      <div className={`max-w-[85%] whitespace-pre-wrap break-words rounded-2xl bg-primary px-3 py-2 text-sm text-primary-foreground ${failed ? "" : "opacity-60"}`}>{text}</div>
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
