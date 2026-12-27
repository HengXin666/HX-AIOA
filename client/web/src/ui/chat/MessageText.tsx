import { MENTION_SEQ_SUFFIX, POINT_MESSAGE_MENTION, TOPIC_REF_WORD, topicRefs } from "@hx-aioa/protocol";
import { Markdown } from "@hx/ui/agent";
import { createContext, memo, useContext, useMemo, type ComponentProps } from "react";
import { remarkSoftBreaks } from "../../agentgui/softbreaks";
import { MENTION_RE } from "../MessageParts";
import { TOPIC_REF_TEXT, TopicRefText } from "./TopicRefText";
import { ExtAnchor, ExtLinkOn } from "./ExtLinkText";

// 群消息正文按 Markdown 画 (对照安卓 chat/Markdown.kt MarkdownText); @ 提及加粗着色, 代码与链接里的不算
const MENTION_CLASS = "aioa-mention font-medium text-brand [.bg-primary_&]:text-current [.bg-primary_&]:underline";

type MdNode = {
  type: string;
  value?: string;
  children?: MdNode[];
  data?: Record<string, unknown>;
};
const SKIP = new Set(["link", "linkReference", "inlineCode", "code", "html"]);

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const WORD = /[A-Za-z0-9_]/;
// 切点 ui.chat.message.mention 的 core: @ 到的名字 (#661) 整段算一个提及, 含空格也认 ("@Hark 2"), 长的先比; 其余照 MENTION_RE
// 名字后紧跟的同名序号 "#2" 算名字的一部分; 英文名后面还接着英文字母数字是另一个词, 其余 (中文, 标点) 照认, 同服务端 textMentions 与安卓 Markdown.kt (#1781); 全角 ＠ 同 @
export function mentionRe(names: readonly string[] = []): RegExp {
  const known = names
    .filter((n) => n.trim())
    .sort((a, b) => b.length - a.length)
    .map((n) => `[@＠]${escape(n)}(?:${MENTION_SEQ_SUFFIX})?${WORD.test(n.at(-1)!) ? "(?![A-Za-z0-9_])" : ""}`);
  return known.length ? new RegExp(`(${known.join("|")}|${MENTION_RE.source.slice(1, -1)})`, "gi") : MENTION_RE;
}

export function splitMentions(text: string, re: RegExp = MENTION_RE): MdNode[] {
  return text
    .split(re)
    .map((s, i): MdNode =>
      i % 2 === 1
        ? {
            type: "mention",
            data: { hName: "span" },
            children: [{ type: "text", value: s }],
          }
        : { type: "text", value: s },
    )
    .filter((n) => n.type === "mention" || n.value !== "");
}

// 切点 ui.chat.message.topicref 的 core (#1782): 议题#号 (协议 topicRefs) 拆成一段 span, 由 Span 画成胶囊; 代码与链接里的不拆
export function splitTopicRefs(text: string): MdNode[] {
  const out: MdNode[] = [];
  let at = 0;
  for (const h of topicRefs(text)) {
    if (h.start > at) out.push({ type: "text", value: text.slice(at, h.start) });
    out.push({ type: "topicref", data: { hName: "span" }, children: [{ type: "text", value: text.slice(h.start, h.end) }] });
    at = h.end;
  }
  if (at < text.length) out.push({ type: "text", value: text.slice(at) });
  return out;
}

const splitText = (value: string, re: RegExp): MdNode[] =>
  (value.includes(TOPIC_REF_WORD) ? splitTopicRefs(value) : [{ type: "text", value }]).flatMap((n) => (n.type === "text" && /[@＠]/.test(n.value!) ? splitMentions(n.value!, re) : [n]));

function walk(node: MdNode, re: RegExp): void {
  if (!node.children || SKIP.has(node.type)) return;
  node.children = node.children.flatMap((c) => (c.type === "text" && c.value && (/[@＠]/.test(c.value) || c.value.includes(TOPIC_REF_WORD)) ? splitText(c.value, re) : (walk(c, re), [c])));
}

// remark 插件: 把文字里的 @名字 与 议题#号 包成 span; HX-UI Markdown 的白名单会去掉 class, 样式在 span 组件上按 @ 开头补
export const remarkMentions = (names?: readonly string[]) => (tree: MdNode) => walk(tree, mentionRe(names));
// 段内单个换行照写的分行 (#1822), 同 Agent GUI 会话与安卓 MarkdownText
const PLUGINS = [remarkSoftBreaks, () => remarkMentions()];
function Span({ node: _node, ...p }: ComponentProps<"span"> & { node?: unknown }) {
  const text = typeof p.children === "string" ? p.children : "";
  if (TOPIC_REF_TEXT.test(text)) return <TopicRefText text={text} />;
  return /^[@＠]/.test(text) ? <span {...p} className={MENTION_CLASS} data-point={POINT_MESSAGE_MENTION} /> : <span {...p} />;
}
// 外部链接 (#1852, 切点 ui.chat.message.link): a 换成 ExtAnchor, 按 外观 → 外部链接 画胶囊, 原样网址时与改前一样
const COMPONENTS = { span: Span, a: ExtAnchor };

/** 一条消息 @ 到的名字, MessageItem 给它下面的卡片 (回合卡, 聚合卡) 里的正文段用 (#1781)。 */
export const MentionNames = createContext<readonly string[] | undefined>(undefined);

// names: 这条消息 @ 到的名字 (按 mentions 查), 让含空格的名字整段高亮; 不给就用外层 MentionNames
// extLinks: 外链画不画胶囊 (#1852 分期), 第二期的入口 (云 Agent 对话) 传 false 照旧画原文
export const MessageText = memo(function MessageText({ text, names, extLinks = true }: { text: string; names?: readonly string[]; extLinks?: boolean }) {
  const outer = useContext(MentionNames);
  const key = (names ?? outer)?.join("\n") ?? "";
  const plugins = useMemo(() => (key ? [remarkSoftBreaks, () => remarkMentions(key.split("\n"))] : PLUGINS), [key]);
  const md = (
    <Markdown size="sm" codeTheme="auto" remarkPlugins={plugins} components={COMPONENTS} className="aioa-msg-md min-w-0 [.bg-primary_&]:text-current">
      {text}
    </Markdown>
  );
  return extLinks ? md : <ExtLinkOn.Provider value={false}>{md}</ExtLinkOn.Provider>;
});
