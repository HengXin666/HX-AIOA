import { TYPING_THROTTLE_MS, type ChatMeta } from "@hx-aioa/protocol";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { filterCandidates, MentionList, queryAt, useCandidates, type Candidate } from "./chat/Mentions";
import { chats, textOf, type Message } from "../core/chats";
import { MEMO_GROUP } from "../core/constants";
import { link } from "../core/link";
import { composeBus } from "../core/compose-bus";
import { ChatInput, useDraft } from "./chat-view";

const DRAFT = "aioa.draft.";

type Props = { channel: string; meta: ChatMeta | undefined; reply: Message | null; onClearReply: () => void };

// 输入框 (外观与按键在 chat-view/ChatInput, 与云 Agent 对话共用): 草稿存本地 (刷新, 版本更新不丢); 输入时最多每 4 秒报一次 "正在输入"; @ 候选
export function Composer({ channel, meta, reply, onClearReply }: Props) {
  const [text, setDraft] = useDraft(DRAFT + channel);
  const lastTyping = useRef(0);
  const box = useRef<HTMLTextAreaElement>(null);
  // @ 选择: 光标前有 "@词" 时弹出; picked 记 "@名字" 对应的 id, 发送时只带还留在文字里的
  const [at, setAt] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const picked = useRef(new Map<string, string>());
  const candidates = filterCandidates(useCandidates(channel, meta, at !== null), at ?? "");
  const showAt = at !== null && candidates.length > 0;

  const caret = (v: string) => {
    const el = box.current;
    const q = el ? queryAt(v.slice(0, el.selectionStart ?? v.length)) : null;
    setAt(q);
    setIndex(0);
  };

  const pick = (c: Candidate) => {
    const el = box.current;
    if (!el) return;
    const end = el.selectionStart ?? text.length;
    const start = text.slice(0, end).lastIndexOf("@");
    const tag = `@${c.name} `;
    const next = text.slice(0, start) + tag + text.slice(end);
    picked.current.set(`@${c.name}`, c.id);
    change(next);
    setAt(null);
    requestAnimationFrame(() => el.setSelectionRange(start + tag.length, start + tag.length));
  };

  // 点头像 "@TA": 插到光标处, 记下要 @ 的 id
  useEffect(
    () =>
      composeBus.on((x) => {
        if (x.channel !== channel) return;
        const el = box.current;
        const cur = el?.value ?? "";
        const pos = el?.selectionStart ?? cur.length;
        const tag = `@${x.name} `;
        const pre = cur.slice(0, pos);
        const next = pre + (pre && !/\s$/.test(pre) ? " " : "") + tag + cur.slice(pos);
        picked.current.set(`@${x.name}`, x.id);
        change(next);
        requestAnimationFrame(() => {
          el?.focus();
          const at = next.length - cur.slice(pos).length;
          el?.setSelectionRange(at, at);
        });
      }),
    [channel],
  );

  const change = (v: string) => {
    setDraft(v);
    const now = Date.now();
    if (v && channel !== MEMO_GROUP && now - lastTyping.current >= TYPING_THROTTLE_MS) {
      lastTyping.current = now;
      link.write({ t: "typing", channel });
    }
  };

  const send = () => {
    const t = text.trim();
    if (!t) return;
    const mentions = [...picked.current].filter(([tag]) => t.includes(tag)).map(([, id]) => id);
    chats.send(channel, t, { reply: reply ?? undefined, mentions });
    picked.current.clear();
    lastTyping.current = 0;
    change("");
    onClearReply();
    box.current?.focus();
  };

  // @ 候选开着时上下键选, 回车 / Tab 选中, Esc 收起; 其余交给 ChatInput (回车发送, Esc 取消引用)
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!showAt || e.nativeEvent.isComposing) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setIndex((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + candidates.length) % candidates.length);
      return true;
    }
    if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      pick(candidates[index] ?? candidates[0]!);
      return true;
    }
    if (e.key === "Escape") {
      e.stopPropagation();
      setAt(null);
      return true;
    }
    return false;
  };

  return (
    <ChatInput
      value={text}
      onValueChange={(v) => {
        change(v);
        caret(v);
      }}
      onSend={send}
      quote={reply && `引用 ${reply.source.name}: ${textOf(reply).split("\n")[0]}`}
      onClearQuote={onClearReply}
      inputRef={box}
      onKeyDown={onKey}
      onBlur={() => setAt(null)}
      overlay={showAt && <MentionList items={candidates} index={index} onPick={pick} />}
    />
  );
}
