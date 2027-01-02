import { CodeBlock, Markdown } from "@hx/ui/agent";
import { isInAppHref, MAX_VIEW_MD } from "@hx-aioa/protocol";
import type { ComponentProps } from "react";
import { EXTERNAL } from "./data";

// 代码块与 Markdown 正文 (插件界面 1.13 code / md, 与安卓 KitCode / KitMarkdown 同名): 都是 HX-UI 件, 这里只定插件界面的默认值

/** 代码块: 等宽, 语言标, 标题, 超过 maxLines 折叠; copy 时顶部一行常显复制 (HX-UI CodeBlock card), 否则复制悬停才出。 */
export function KitCode({ code, lang, title, maxLines, copy }: { code: string; lang?: string; title?: string; maxLines?: number; copy?: boolean }) {
  return (
    <div data-kit="code" className="min-w-0">
      <CodeBlock code={code} language={lang} title={title} theme="auto" collapse={maxLines ?? 0} lineNumbers={code.includes("\n")} variant={copy ? "card" : "panel"} />
    </div>
  );
}

type MdNode = { type: string; value?: string; children?: MdNode[] };
// 插件给的 Markdown 关掉原生 HTML: html 节点原样当文字显示, 不进 DOM
const plainHtml = (n: MdNode): void => {
  for (const c of n.children ?? []) {
    if (c.type === "html") c.type = "text";
    else plainHtml(c);
  }
};
const remarkNoHtml = () => plainHtml;

// 链接走 KitLink 规则: 站内地址 (#/) 本页跳, 外链新标签页
const Anchor = ({ href, children }: ComponentProps<"a">) => (
  <a href={href} {...(href && !isInAppHref(href) ? EXTERNAL : {})}>
    {children}
  </a>
);

// 插件正文里的标题压到区块小标题一档, 不和页头抢 (三档字: 标题 / 正文 / 次要)
const Heading = ({ children }: ComponentProps<"h4">) => <h4 className="mt-3 mb-1 text-sm font-semibold first:mt-0">{children}</h4>;
const MD_PARTS = { a: Anchor, h1: Heading, h2: Heading, h3: Heading };

/** 一段 Markdown 正文 (至多 8000 字, 超出截断), 紧凑排版, 代码配色跟随亮暗。 */
export function KitMarkdown({ text }: { text: string }) {
  return (
    <div data-kit="md" className="min-w-0 text-sm">
      <Markdown size="sm" codeTheme="auto" remarkPlugins={[remarkNoHtml]} components={MD_PARTS}>
        {text.slice(0, MAX_VIEW_MD)}
      </Markdown>
    </div>
  );
}
