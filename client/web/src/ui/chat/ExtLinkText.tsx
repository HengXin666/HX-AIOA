import { extLinkOf, POINT_MESSAGE_LINK, POINT_MESSAGE_LINK_CARD, type ExtLink } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { createContext, isValidElement, useContext, type ComponentProps, type ReactNode } from "react";
import { useExtLinkPrefs, type ExtLinkPrefs } from "../../core/appearance";
import { chats, titleOf } from "../../core/chats";
import { selfHosts, useExtTitle } from "../../core/ext-links";
import { copyText, KitExtLink, KitExtLinkCard } from "../kit";
import { TopicRefText } from "./TopicRefText";

// 正文里一条外部链接 (#1852, 切点 ui.chat.message.link): 按 外观 → 外部链接 的版式画, 全在本机算 (协议 extLinkOf 拆字段 + 本机标题), 不发请求;
// 消息里存的仍是原 URL, 点开仍是原 href (中键 / Ctrl 新标签页照旧); 版式选 原样网址 或入口没进这一期 (ExtLinkOn = false) 时与改前一样画原文
// 本站议题链接走已有的议题引用 (TopicRefText), 本站群链接用本机群名; 悬浮卡 (切点 ui.chat.message.link.card) 只用画胶囊时已有的数据

/** 这一处正文画不画外链胶囊: 第一期的入口是默认的 true, 第二期的入口 (云 Agent 对话等) 传 false 照旧画原文。 */
export const ExtLinkOn = createContext(true);

// 同 HX-UI Markdown 的默认链接样式 (原样网址时用)
const RAW = "font-medium text-brand underline decoration-brand/35 underline-offset-[3px] transition-colors duration-150 hover:decoration-brand";

const textOf = (n: ReactNode): string => (typeof n === "string" || typeof n === "number" ? String(n) : Array.isArray(n) ? n.map(textOf).join("") : isValidElement<{ children?: ReactNode }>(n) ? textOf(n.props.children) : "");
// 裸链接 (自动识别的) 的文字就是网址本身, 可能少了协议头
const bare = (text: string, href: string): boolean => {
  const t = text.trim();
  return t === href || `https://${t}` === href || `http://${t}` === href || `https://${t}/` === href || `http://${t}/` === href || href.replace(/\/$/, "") === t;
};

function Card({ value, title, from }: { value: ExtLink; title?: string; from?: string }) {
  return (
    <div data-point={POINT_MESSAGE_LINK_CARD}>
      <KitExtLinkCard
        value={value}
        title={title}
        from={from}
        actions={
          <>
            <Button size="xs" asChild>
              <a href={value.url} target="_blank" rel="noreferrer">
                打开
              </a>
            </Button>
            <Button size="xs" variant="outline" onClick={() => copyText(value.url, "链接")}>
              复制链接
            </Button>
          </>
        }
      />
    </div>
  );
}

/** 画一条已拆好的链接; label 是作者写的链接文字 (裸链接没有)。 */
export function ExtLinkText({ value, label, prefs }: { value: ExtLink; label?: string; prefs: ExtLinkPrefs }) {
  const cached = useExtTitle(prefs.title ? value : null);
  if (prefs.look === "raw") return null;
  if (value.kind === "site-topic" && value.topic) return <TopicRefText text={`议题#${value.topic}`} />;
  const room = value.kind === "site-chat" && value.room ? chats.meta(value.room) : undefined;
  const short = room ? titleOf(room) : undefined;
  const v = short ? { ...value, short } : value;
  const title = cached?.title;
  return (
    <KitExtLink
      value={v}
      label={label}
      title={prefs.title ? title : undefined}
      state={cached?.state}
      look={prefs.look}
      point={POINT_MESSAGE_LINK}
      card={prefs.card ? <Card value={v} title={title} from={title ? "打开过的 GitHub 页 (本机)" : undefined} /> : undefined}
    />
  );
}

/** HX-UI Markdown 的 a 组件: 外部链接按版式画胶囊, 其余 (站内相对链接, mailto, 原样网址, 第二期入口) 照旧。 */
export function ExtAnchor({ node: _node, href = "", children, className, ...rest }: ComponentProps<"a"> & { node?: unknown }) {
  const on = useContext(ExtLinkOn);
  const prefs = useExtLinkPrefs();
  const value = on && prefs.look !== "raw" ? extLinkOf(href, prefs.site ? selfHosts() : []) : null;
  if (!value)
    return (
      <a href={href} className={className ?? RAW} {...(/^https?:\/\//i.test(href) ? { target: "_blank", rel: "noopener noreferrer" } : {})} {...rest}>
        {children}
      </a>
    );
  const text = textOf(children);
  return <ExtLinkText value={value} label={text && !bare(text, href) ? text : undefined} prefs={prefs} />;
}
