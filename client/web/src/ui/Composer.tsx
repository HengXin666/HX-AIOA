import { TYPING_THROTTLE_MS, type ChatMeta } from "@hx-aioa/protocol";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { MentionList, useCandidates, type Candidate } from "./chat/Mentions";
import { flatten, groupCandidates } from "./chat/mention-groups";
import { backspaceTag, quoteMention, sentMentions, snapCaret, swapQuoteTag, tagOf, typedQuery, typedTags } from "./chat/quote-mention";
import { currentUser } from "../core/auth";
import { chats, textOf, type Message } from "../core/chats";
import { MEMO_GROUP } from "../core/constants";
import { link } from "../core/link";
import { composeBus } from "../core/compose-bus";
import { findProject, joinedProject, projectKeyOf, useProjects } from "../core/projects";
import { ChatInput, useDraft, type RowAction } from "./chat-view";

const DRAFT = "aioa.draft.";

// extras: + 弹出的竖排菜单, 发送内容的入口 (图片, 文件), 群里另有 接入 Agent (#565)
type Props = { channel: string; meta: ChatMeta | undefined; reply: Message | null; onClearReply: () => void; extras?: RowAction[] };

// 未加入项目的群 (服务端 role 为空): 输入框提示发言即加入
function useJoinHint(channel: string): string | undefined {
  const { view } = useProjects();
  const key = projectKeyOf(view, channel);
  const p = findProject(view, key);
  return p && !joinedProject(view, key) ? `发言即加入项目 "${p.name}"` : undefined;
}

// 输入框 (外观与按键在 chat-view/ChatInput, 与云 Agent 对话共用): 草稿存本地 (刷新, 版本更新不丢); 输入时最多每 4 秒报一次 "正在输入"; @ 候选; 引用即 @
export function Composer({ channel, meta, reply, onClearReply, extras }: Props) {
  const [text, setDraft] = useDraft(DRAFT + channel);
  const lastTyping = useRef(0);
  const box = useRef<HTMLTextAreaElement>(null);
  // @ 选择: 光标前有 "@词" 时弹出; picked 记 "@名字" 对应的 id, 发送时只带还留在文字里的
  const [at, setAt] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const picked = useRef(new Map<string, string>());
  // 引用时自动带上的 "@名字": 换引用或取消引用时换掉 (用户改过就不动)
  const quoteTag = useRef<string | null>(null);
  const input = useCandidates(channel, meta, at !== null);
  const groups = groupCandidates(input, at ?? "");
  // 手打 @名字 也认 (#661, 含空格的名字): 全部候选, 不按当前输入过滤
  const every = [...input.head, ...input.bots, ...input.users];
  // 选中的与手打对上候选的 @名字 都算实体: 整段高亮, 整段删
  const tags = () => [...picked.current.keys(), ...typedTags(text, every).keys()];
  const flat = flatten(groups);
  const showAt = at !== null && flat.length > 0;
  const joinHint = useJoinHint(channel);

  useEffect(() => {
    const target = reply && meta?.kind !== "dm" ? quoteMention(reply, currentUser()?.id, meta?.agents) : null;
    if (target) picked.current.set(target.tag, target.id);
    const next = swapQuoteTag(box.current?.value ?? text, quoteTag.current, target?.tag ?? null);
    quoteTag.current = target?.tag ?? null;
    setDraft(next);
    if (target) requestAnimationFrame(() => box.current?.focus());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reply?.seq]);

  const caret = (v: string) => {
    const el = box.current;
    const q = el ? typedQuery(v.slice(0, el.selectionStart ?? v.length), every.map((c) => c.name)) : null;
    setAt(q);
    setIndex(0);
  };

  const pick = (c: Candidate) => {
    const el = box.current;
    if (!el) return;
    const end = el.selectionStart ?? text.length;
    const start = text.slice(0, end).lastIndexOf("@");
    const tag = `${tagOf(c.name)} `;
    const next = text.slice(0, start) + tag + text.slice(end);
    picked.current.set(tagOf(c.name), c.id);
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
        const tag = `${tagOf(x.name)} `;
        const pre = cur.slice(0, pos);
        const next = pre + (pre && !/\s$/.test(pre) ? " " : "") + tag + cur.slice(pos);
        picked.current.set(tagOf(x.name), x.id);
        change(next);
        requestAnimationFrame(() => {
          el?.focus();
          const at = next.length - cur.slice(pos).length;
          el?.setSelectionRange(at, at);
        });
      }),
    [channel],
  );

  // @ 键: 在光标处插一个 "@" 并弹出候选
  const mention = () => {
    const el = box.current;
    if (!el) return;
    const pos = el.selectionStart ?? text.length;
    const pre = text.slice(0, pos);
    const ins = `${pre && !/\s$/.test(pre) ? " " : ""}@`;
    change(pre + ins + text.slice(pos));
    setAt("");
    setIndex(0);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(pos + ins.length, pos + ins.length);
    });
  };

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
    chats.send(channel, t, { reply: reply ?? undefined, mentions: sentMentions(t, new Map([...typedTags(t, every), ...picked.current])) });
    picked.current.clear();
    quoteTag.current = null;
    lastTyping.current = 0;
    change("");
    onClearReply();
    box.current?.focus();
  };

  // @ 候选开着时上下键选, 回车 / Tab 选中, Esc 收起; 其余交给 ChatInput (回车发送, Esc 取消引用)
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    // @ 实体整段删 (#661)
    const el = box.current;
    if (e.key === "Backspace" && !e.nativeEvent.isComposing && !e.altKey && !e.ctrlKey && !e.metaKey && el && el.selectionStart === el.selectionEnd) {
      const r = backspaceTag(text, el.selectionStart ?? 0, tags());
      if (r) {
        e.preventDefault();
        change(r.text);
        setAt(null);
        requestAnimationFrame(() => el.setSelectionRange(r.caret, r.caret));
        return true;
      }
    }
    if (!showAt || e.nativeEvent.isComposing) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setIndex((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + flat.length) % flat.length);
      return true;
    }
    if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      pick((flat[index] ?? flat[0]!).c);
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
      placeholder={joinHint && `${joinHint} (Enter 发送, Shift+Enter 换行)`}
      inputRef={box}
      onKeyDown={onKey}
      onBlur={() => setAt(null)}
      overlay={showAt && <MentionList groups={groups} index={index} onPick={pick} />}
      extras={extras}
      onMention={meta?.members ? mention : undefined}
      marks={tags()}
      onSelect={() => {
        const el = box.current;
        if (!el || el.selectionStart !== el.selectionEnd) return;
        const to = snapCaret(el.value, el.selectionStart ?? 0, tags());
        if (to !== el.selectionStart) el.setSelectionRange(to, to);
      }}
    />
  );
}
