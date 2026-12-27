import { TYPING_THROTTLE_MS, type ChatMeta } from "@hx-aioa/protocol";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MutableRefObject, type ReactNode } from "react";
import { Button } from "@hx/ui/ui/button";
import { X } from "lucide-react";
import { mentionsAgent } from "../core/topic-model";
import { TopicNewIcon, kitToast, useKitImagePicker } from "./kit";
import { MentionList, useCandidates, type Candidate } from "./chat/Mentions";
import { flatten, groupCandidates } from "./chat/mention-groups";
import { quoteChain } from "./chat/quote-chain";
import { backspaceTag, insertMention, pickMention, quoteMention, sentMentions, skipTag, snapCaret, swapQuoteTag, tagOf, typedQuery, typedTags, type Edit } from "./chat/quote-mention";
import { currentUser } from "../core/auth";
import { chats, textOf, type Message } from "../core/chats";
import { MEMO_GROUP } from "../core/constants";
import { link } from "../core/link";
import { composeBus } from "../core/compose-bus";
import { findProject, joinedProject, projectKeyOf, useProjects } from "../core/projects";
import { ChatInput, useDraft, type RowAction } from "./chat-view";

const DRAFT = "aioa.draft.";

// extras: + 弹出的竖排菜单, 发送内容的入口 (图片, 文件), 群里另有 接入 Agent (#565)
// 议题 (#832): topic 发进这个议题 (scope 是输入卡左侧的 "发到议题"); onAgentAt 报文字里有没有 @Agent (开成议题开关);
// intercept 接管这一次发送 (开成议题: 先开议题再发进去), 失败时草稿放回; handle 给托盘上的 "发送并开议题" 键与标题预填用
export type ComposerHandle = { send: () => void; draft: () => { text: string; tags: string[] } };
type Props = {
  channel: string;
  meta: ChatMeta | undefined;
  reply: Message | null;
  onClearReply: () => void;
  extras?: RowAction[];
  topic?: number;
  scope?: ReactNode;
  placeholder?: string;
  onAgentAt?: (has: boolean) => void;
  intercept?: (text: string, mentions: string[], reply: Message | null) => Promise<void> | null;
  handle?: MutableRefObject<ComposerHandle | null>;
  // 输入框里粘贴的图先放进输入卡顶部的待发托盘, 发送时随这句话一起发 (#1312); 只开在群聊与议题
  pasteImages?: boolean;
};

type Pic = { file: File; url: string };
const imagesOf = (d: DataTransfer | null): File[] => [...(d?.files ?? [])].filter((f) => f.type.startsWith("image/"));

// 待发的图: 缩略图一排, 每张右上角可去掉
function PicTray({ pics, onRemove }: { pics: Pic[]; onRemove: (i: number) => void }) {
  return (
    <div className="mx-3 mt-2.5 flex flex-wrap gap-2" data-composer-pics={pics.length}>
      {pics.map((p, i) => (
        <span key={p.url} className="relative size-16 overflow-hidden rounded-lg border border-border">
          <img src={p.url} alt={p.file.name} className="size-full object-cover" />
          <Button size="icon-xs" variant="secondary" aria-label={`去掉 ${p.file.name}`} title="去掉" onClick={() => onRemove(i)} className="absolute top-0.5 right-0.5 size-5 rounded-full opacity-90">
            <X />
          </Button>
        </span>
      ))}
    </div>
  );
}

// 未加入项目的群 (服务端 role 为空): 输入框提示发言即加入
function useJoinHint(channel: string): string | undefined {
  const { view } = useProjects();
  const key = projectKeyOf(view, channel);
  const p = findProject(view, key);
  return p && !joinedProject(view, key) ? `发言即加入项目 "${p.name}"` : undefined;
}

// 输入框 (外观与按键在 chat-view/ChatInput, 与云 Agent 对话共用): 草稿存本地 (刷新, 版本更新不丢); 输入时最多每 4 秒报一次 "正在输入"; @ 候选; 引用即 @
export function Composer({ channel, meta, reply, onClearReply, extras, topic, scope, placeholder, onAgentAt, intercept, handle, pasteImages }: Props) {
  const [text, setDraft] = useDraft(DRAFT + channel + (topic ? `.t${topic}` : ""));
  const lastTyping = useRef(0);
  const box = useRef<HTMLTextAreaElement>(null);
  // @ 选择: 光标前有 "@词" 时弹出; picked 记 "@名字" 对应的 id, 发送时只带还留在文字里的
  const [at, setAt] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const picked = useRef(new Map<string, string>());
  // 引用时自动带上的 "@名字": 换引用或取消引用时换掉 (用户改过就不动)
  const quoteTag = useRef<string | null>(null);
  const input = useCandidates(channel, meta, at !== null, topic);
  const groups = groupCandidates(input, at ?? "");
  // 手打 @名字 也认 (#661, 含空格的名字): 全部候选, 不按当前输入过滤
  const every = [...input.head, ...input.bots, ...input.users];
  // 选中的与手打对上候选的 @名字 都算实体: 整段高亮, 整段删
  const tags = () => [...picked.current.keys(), ...typedTags(text, every).keys()];
  const flat = flatten(groups);
  const showAt = at !== null && flat.length > 0;
  const joinHint = useJoinHint(channel);
  const [pics, setPics] = useState<Pic[]>([]);
  const picker = useKitImagePicker();
  const dropPics = (keep: (i: number) => boolean) =>
    setPics((old) => {
      for (const [i, p] of old.entries()) if (!keep(i)) URL.revokeObjectURL(p.url);
      return old.filter((_, i) => keep(i));
    });
  // 粘贴: 原生监听挂在输入框上, 先于会话外层 Dropzone 的 paste (那边会把图立刻单独发出去); 只拦图片, 文字与别的文件照旧
  useEffect(() => {
    const el = box.current;
    if (!pasteImages || !el) return;
    const on = (e: ClipboardEvent) => {
      const images = imagesOf(e.clipboardData);
      if (!images.length) return;
      e.preventDefault();
      e.stopPropagation();
      void picker.prepare(images, { crop: "none", multiple: true }).then(
        (ps) => setPics((old) => [...old, ...ps.map((p) => ({ file: new File([p.blob], p.name, { type: p.mime }), url: p.preview }))]),
        (err: unknown) => kitToast.error(`图片没放进来: ${err instanceof Error ? err.message : String(err)}`),
      );
    };
    el.addEventListener("paste", on);
    return () => el.removeEventListener("paste", on);
  }, [pasteImages, picker]);
  // 文字与光标一起改 (#689): 新文字落进输入框后在同一次提交里放光标, 不等下一帧, 也不被弹层关闭时的焦点归还抢走
  const caretTo = useRef<number | null>(null);
  const placeCaret = () => {
    const el = box.current;
    const to = caretTo.current;
    if (!el || to === null || el.value.length < to) return;
    caretTo.current = null;
    el.focus();
    el.setSelectionRange(to, to);
  };
  useLayoutEffect(placeCaret, [text]);
  const apply = (e: Edit) => {
    caretTo.current = e.caret;
    if (e.text === (box.current?.value ?? text)) placeCaret();
    else change(e.text);
  };

  useEffect(() => {
    const target = reply && meta?.kind !== "dm" ? quoteMention(reply, currentUser()?.id, meta?.agents, quoteChain(channel)) : null;
    if (target) picked.current.set(target.tag, target.id);
    const next = swapQuoteTag(box.current?.value ?? text, quoteTag.current, target?.tag ?? null);
    quoteTag.current = target?.tag ?? null;
    if (target) caretTo.current = next.length;
    setDraft(next);
    if (target && next === (box.current?.value ?? text)) placeCaret();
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
    picked.current.set(tagOf(c.name), c.id);
    apply(pickMention(text, el.selectionStart ?? text.length, c.name));
    setAt(null);
  };

  // 点头像 "@TA": 插到光标处, 记下要 @ 的 id
  useEffect(
    () =>
      composeBus.on((x) => {
        if (x.channel !== channel) return;
        const el = box.current;
        const cur = el?.value ?? "";
        el?.focus();
        if (x.pick) {
          const pos = el?.selectionStart ?? cur.length;
          const pre = cur.slice(0, pos);
          const ins = `${pre && !/\s$/.test(pre) ? " " : ""}@`;
          apply({ text: pre + ins + cur.slice(pos), caret: pos + ins.length });
          setAt("");
          setIndex(0);
          return;
        }
        picked.current.set(tagOf(x.name), x.id);
        apply(insertMention(cur, el?.selectionStart ?? cur.length, x.name));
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
    apply({ text: pre + ins + text.slice(pos), caret: pos + ins.length });
    setAt("");
    setIndex(0);
  };

  const change = (v: string) => {
    setDraft(v);
    const now = Date.now();
    if (v && channel !== MEMO_GROUP && now - lastTyping.current >= TYPING_THROTTLE_MS) {
      lastTyping.current = now;
      link.write({ t: "typing", channel });
    }
  };

  // 开成议题开关只在 @ 到 Agent 时出 (切点 ui.chat.topic.open)
  const hasAgent = mentionsAgent(sentMentions(text, new Map([...typedTags(text, every), ...picked.current])));
  useEffect(() => onAgentAt?.(hasAgent), [hasAgent]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = () => {
    const t = text.trim();
    if (!t && !pics.length) return;
    const mentions = sentMentions(t, new Map([...typedTags(t, every), ...picked.current]));
    const files = pics.map((p) => p.file);
    const scoped = { reply: reply ?? undefined, ...(topic ? { topic } : {}) };
    const taken = t ? intercept?.(t, mentions, reply) : null;
    if (taken) void taken.then(() => files.length && chats.sendFiles(channel, files, scoped), () => setDraft(t));
    else if (files.length) chats.sendFiles(channel, files, { ...scoped, text: t, mentions });
    else chats.send(channel, t, { ...scoped, mentions });
    dropPics(() => false);
    picked.current.clear();
    quoteTag.current = null;
    lastTyping.current = 0;
    change("");
    onClearReply();
    box.current?.focus();
  };

  if (handle) handle.current = { send, draft: () => ({ text, tags: tags() }) };

  // @ 候选开着时上下键选, 回车 / Tab 选中, Esc 收起; 其余交给 ChatInput (回车发送, Esc 取消引用)
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    // @ 实体整段删 (#661)
    const el = box.current;
    if (e.key === "Backspace" && !e.nativeEvent.isComposing && !e.altKey && !e.ctrlKey && !e.metaKey && el && el.selectionStart === el.selectionEnd) {
      const r = backspaceTag(text, el.selectionStart ?? 0, tags());
      if (r) {
        e.preventDefault();
        apply(r);
        setAt(null);
        return true;
      }
    }
    // 左右键整体跳过 @ 实体 (#1065): 不拦的话浏览器先走一格进实体, onSelect 又把光标挪回末尾, 左键永远出不去; Shift 时选区整段扩
    if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !e.nativeEvent.isComposing && !e.altKey && !e.ctrlKey && !e.metaKey && el && (e.shiftKey || el.selectionStart === el.selectionEnd)) {
      const back = el.selectionDirection === "backward";
      const anchor = back ? el.selectionEnd : el.selectionStart;
      const to = skipTag(text, back ? el.selectionStart : el.selectionEnd, tags(), e.key === "ArrowLeft" ? -1 : 1);
      if (to !== null) {
        e.preventDefault();
        if (e.shiftKey) el.setSelectionRange(Math.min(anchor, to), Math.max(anchor, to), to < anchor ? "backward" : "forward");
        else el.setSelectionRange(to, to);
        setAt(null);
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
      // 开成议题打开时 (#832), 发送键与回车就是 "发送并开议题": 换成议题图标与同名提示, 不与托盘上的键各说各的
      action={
        intercept && (
          <Button size="icon" aria-label="发送并开议题" title="发送并开议题 (Enter)" disabled={!text.trim() && !pics.length} onClick={send} className="aioa-send mb-0.5 size-8 shrink-0 rounded-full disabled:opacity-100" data-topic-send="">
            <TopicNewIcon />
          </Button>
        )
      }
      quote={reply && `引用 ${reply.source.name}: ${textOf(reply).split("\n")[0]}`}
      onClearQuote={onClearReply}
      placeholder={placeholder ?? (joinHint && `${joinHint} (Enter 发送, Shift+Enter 换行)`)}
      scope={scope}
      attachments={pics.length > 0 && <PicTray pics={pics} onRemove={(at) => dropPics((i) => i !== at)} />}
      ready={pics.length > 0}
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
