import { HoverCard, HoverCardContent, HoverCardTrigger } from "@hx/ui/ui/hover-card";
import { EXT_LINK_KIND_TEXT, extLinkHostHint, extLinkTitle, type ExtLink, type ExtLinkKind, type ExtLinkLook } from "@hx-aioa/protocol";
import { BookOpen, CircleDot, FileCode, GitCommitHorizontal, GitPullRequest, Globe, MessagesSquare, PlayCircle, Tag, User, FolderGit2, type LucideIcon } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import { TopicIcon } from "./agent-icon";
import { KIT_COLS } from "./layout";
import { KIT_TEXT } from "./tone";

// 消息正文里一条外部链接 (#1852, 安卓同名 KitExtLink), 版式 (外观 → 外部链接, 默认胶囊):
// pill 胶囊 = 图标 + 短名 + 本机标题 (有才画, 没有时画 URL 里就有的补充, 灰字); compact 紧凑 = 图标 + 短名; link 文字链 = 图标 + 短名带下划线; raw 原样网址由宿主直接画原文
// 图标是内置字形 (不取 favicon, 0 请求); 自己的气泡里跟气泡字色 (index.css .aioa-extlink); href 仍是原 URL, 中键与 Ctrl 新标签页照旧
// 悬浮卡 (切点 ui.chat.message.link.card): 给了 card 才包一层 HoverCard, 卡里只画本机已有的数据
const ICON: Record<ExtLinkKind, LucideIcon> = {
  "gh-pr": GitPullRequest,
  "gh-issue": CircleDot,
  "gh-file": FileCode,
  "gh-commit": GitCommitHorizontal,
  "gh-run": PlayCircle,
  "gh-release": Tag,
  "gh-repo": FolderGit2,
  "gh-user": User,
  doc: BookOpen,
  "site-chat": MessagesSquare,
  "site-topic": TopicIcon as LucideIcon,
  web: Globe,
};
// PR 与 issue 按本机缓存里的状态着色 (open / merged / closed), 没有状态时跟正文
const STATE_TONE: Record<string, string> = { open: KIT_TEXT.success, merged: KIT_TEXT.primary, closed: KIT_TEXT.danger, draft: KIT_TEXT.muted };
const PILL =
  "aioa-extlink mx-0.5 inline-flex max-w-[22rem] items-baseline gap-1 rounded-full border border-sem-border bg-sem-card px-1.5 align-baseline text-[0.92em] leading-snug text-sem-text no-underline hover:bg-sem-muted";
const LINK = "aioa-extlink inline-flex items-baseline gap-0.5 font-medium text-sem-info underline decoration-1 underline-offset-2 hover:opacity-80";
const HOVER_OPEN_MS = 300;

export type ExtLinkFace = { value: ExtLink; label?: string; title?: string; state?: string };

function KindIcon({ kind, state, className = "" }: { kind: ExtLinkKind; state?: string; className?: string }) {
  const Icon = ICON[kind];
  return <Icon aria-hidden className={`size-[1em] shrink-0 self-center ${state ? (STATE_TONE[state] ?? "") : ""} ${className}`} />;
}

/** 一条外部链接的胶囊; label 是作者写的链接文字 (有就代替短名), title 是本机标题 (有才给), state 是本机缓存的 PR / issue 状态。 */
export function KitExtLink({ value, label, title, state, look = "pill", onOpen, point, card }: ExtLinkFace & { look?: Exclude<ExtLinkLook, "raw">; onOpen?: (e: MouseEvent<HTMLAnchorElement>) => void; point?: string; card?: ReactNode }) {
  const name = label ?? value.short;
  // 作者写了链接文字 (或文档站) 时名字后跟灰字真实域名 (#1991), 三种版式都画, 文字伪装不了站点
  // 作者写了文字时域名一个字都不省 (防伪装); 胶囊里文档站的域名就是原来的补充, 照旧画在补充位
  const hint = extLinkHostHint(value, label);
  const host = look === "pill" && !label && hint === value.sub ? undefined : hint;
  const sub = title ? extLinkTitle(title) : value.sub !== host ? value.sub : undefined;
  const hostTag = host && <span className={`aioa-extlink-host ${label ? "shrink-0" : "truncate"} text-[0.88em] font-normal text-sem-text-muted [.bg-primary_&]:opacity-80`} data-extlink-host="">{host}</span>;
  const common = { href: value.url, target: "_blank", rel: "noreferrer", onClick: onOpen, "data-point": point, "data-link-look": look, "data-link-kind": value.kind, ...(card ? {} : { title: value.url }) };
  const face =
    look === "link" ? (
      <a {...common} className={LINK}>
        <KindIcon kind={value.kind} state={state} />
        {name}
        {hostTag}
      </a>
    ) : (
      <a {...common} className={PILL}>
        <KindIcon kind={value.kind} state={state} />
        <span className="aioa-extlink-name truncate font-medium">{name}</span>
        {hostTag}
        {look === "pill" && sub && <span className={`aioa-extlink-sub truncate text-sem-text-muted ${title ? "" : "text-[0.88em]"}`}>{sub}</span>}
      </a>
    );
  if (!card) return face;
  return (
    <HoverCard openDelay={HOVER_OPEN_MS} closeDelay={80}>
      <HoverCardTrigger asChild>{face}</HoverCardTrigger>
      <HoverCardContent side="top" align="start" className="w-96 p-3 text-sm" data-testid="extlink-card">
        {card}
      </HoverCardContent>
    </HoverCard>
  );
}

/** 链接详情卡 (悬浮 / 长按): 短名, 原 URL, 站点, 类型, 仓库, 路径, 本机标题与它从哪来; 没有本机标题时这一行不出。actions 是按钮行 (宿主给)。 */
export function KitExtLinkCard({ value, title, from, actions }: { value: ExtLink; title?: string; from?: string; actions?: ReactNode }) {
  const rows: [string, string][] = [
    ["站点", value.host],
    ["类型", EXT_LINK_KIND_TEXT[value.kind]],
  ];
  if (value.repo) rows.push(["仓库", value.repo]);
  else if (value.path && value.path !== "/") rows.push(["路径", value.path]);
  if (value.sub && !value.repo?.endsWith(value.sub)) rows.push(["补充", value.sub]);
  if (title) rows.push(["标题", title]);
  return (
    <div className="flex flex-col gap-1.5" data-extlink-card={value.kind}>
      <div className="flex min-w-0 items-center gap-1.5 font-semibold">
        <KindIcon kind={value.kind} />
        <span className="truncate">{value.short}</span>
      </div>
      <div className="font-mono text-xs break-all text-sem-text-muted">{value.url}</div>
      <dl className={`grid ${KIT_COLS.labelValue} gap-x-2 gap-y-0.5 text-xs`}>
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-sem-text-muted">{k}</dt>
            <dd className="break-words">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="border-t border-dashed border-sem-border pt-1.5 text-xs text-sem-text-muted">{title ? `标题来自: ${from ?? "本机已加载的数据"}` : value.kind === "web" ? "未知站点: 只有域名与路径" : "只用网址里的字段; 本机没有标题"} · 不发请求</div>
      {actions && <div className="mt-1 flex items-center gap-2">{actions}</div>}
    </div>
  );
}
