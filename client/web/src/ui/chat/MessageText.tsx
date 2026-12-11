import { Markdown } from "@hx/ui/agent";
import { memo, type ComponentProps } from "react";
import { MENTION_RE } from "../MessageParts";

// 群消息正文按 Markdown 画 (对照安卓 chat/Markdown.kt MarkdownText); @ 提及加粗着色, 代码与链接里的不算
const MENTION_CLASS = "aioa-mention font-medium text-brand [.bg-primary_&]:text-current [.bg-primary_&]:underline";

type MdNode = {
  type: string;
  value?: string;
  children?: MdNode[];
  data?: Record<string, unknown>;
};
const SKIP = new Set(["link", "linkReference", "inlineCode", "code", "html"]);

export function splitMentions(text: string): MdNode[] {
  return text
    .split(MENTION_RE)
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

function walk(node: MdNode): void {
  if (!node.children || SKIP.has(node.type)) return;
  node.children = node.children.flatMap((c) => (c.type === "text" && c.value?.includes("@") ? splitMentions(c.value) : (walk(c), [c])));
}

// remark 插件: 把文字里的 @名字 包成 span; HX-UI Markdown 的白名单会去掉 class, 样式在 span 组件上按 @ 开头补
export const remarkMentions = () => (tree: MdNode) => walk(tree);
const PLUGINS = [remarkMentions];
function Span({ node: _node, ...p }: ComponentProps<"span"> & { node?: unknown }) {
  const mention = typeof p.children === "string" && p.children.startsWith("@");
  return <span {...p} className={mention ? MENTION_CLASS : p.className} />;
}
const COMPONENTS = { span: Span };

export const MessageText = memo(function MessageText({ text }: { text: string }) {
  return (
    <Markdown size="sm" codeTheme="auto" remarkPlugins={PLUGINS} components={COMPONENTS} className="aioa-msg-md min-w-0 [.bg-primary_&]:text-current">
      {text}
    </Markdown>
  );
});
