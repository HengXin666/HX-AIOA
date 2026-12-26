import { HoverCard, HoverCardContent, HoverCardTrigger } from "@hx/ui/ui/hover-card";
import { TOPIC_STATUS_TEXT, topicFullTitle, topicRefTitle, topicShortTitle, topicTagOf, type TopicRef, type TopicRefLook, type TopicTag, type TopicTagTone } from "@hx-aioa/protocol";
import type { MouseEvent, ReactNode } from "react";
import { TopicDoneIcon, TopicIcon } from "./agent-icon";
import { KIT_TEXT, TONE, tint } from "./tone";

// 消息正文里 议题#号 (#1782, 安卓同名 KitTopicRef), 版式 (外观 → 议题引用, #1838 起默认 分类 + 短标题):
// tag 分类块 = 分类 (淡底着色) + 状态图标 + 短标题, 不显示号; dot 分类点 = 色点 + 分类名 + 短标题;
// pill 胶囊 = 状态图标 + #号 + 标题; compact 紧凑 = 状态图标 + #号; link 文字链 = 状态图标 + 议题#号 带下划线, 颜色跟状态 (后三种照 #1782)
// 进行中 info, 已结 success (topic-done), 放弃 弱色加删除线; 自己的气泡里跟气泡字色 (index.css .aioa-topicref); href 给议题页, 中键与 Ctrl 点开新标签页
// 悬浮卡 (#1838, 切点 ui.chat.message.topicref.card): 给了 card 才包一层 HoverCard, 卡里只画已有的数据, 悬浮本身不发请求
const TONE_OF = { open: KIT_TEXT.primary, done: KIT_TEXT.success, dropped: KIT_TEXT.muted } as const;
const TAG_COLOR: Record<TopicTagTone, string> = { primary: TONE.primary, accent: TONE.accent, danger: TONE.danger, amber: TONE.amber, teal: TONE.teal, green: TONE.green, muted: TONE.muted };
const PILL =
  "aioa-topicref mx-0.5 inline-flex max-w-full items-baseline gap-1 rounded-full border border-sem-border bg-sem-card px-1.5 align-baseline text-[0.92em] leading-snug no-underline hover:bg-sem-muted";
const BLOCK =
  "aioa-topicref mx-0.5 inline-flex max-w-[20rem] items-stretch overflow-hidden rounded-md border border-sem-border bg-sem-card align-baseline text-[0.92em] leading-snug no-underline hover:bg-sem-muted";
const DOT =
  "aioa-topicref mx-0.5 inline-flex max-w-[18rem] items-center gap-1 rounded-full border border-sem-border bg-sem-card px-2 align-baseline text-[0.92em] leading-snug no-underline hover:bg-sem-muted";
const LINK = "aioa-topicref inline-flex items-baseline gap-0.5 font-medium underline decoration-1 underline-offset-2 hover:opacity-80";
const HOVER_OPEN_MS = 350;

export const topicTagColor = (t: TopicTag): string => TAG_COLOR[t.tone];

function StatusIcon({ value, className = "" }: { value: TopicRef; className?: string }) {
  const Icon = value.status === "done" ? TopicDoneIcon : TopicIcon;
  return <Icon aria-label={TOPIC_STATUS_TEXT[value.status]} className={`size-[1.05em] shrink-0 self-center ${TONE_OF[value.status]} ${className}`} />;
}

/** 分类块 (胶囊里与悬浮卡里同一个): 分类色的淡底 + 分类色字。 */
export function KitTopicTag({ tag, className = "" }: { tag: TopicTag; className?: string }) {
  const color = topicTagColor(tag);
  return (
    <span className={`aioa-topicref-tag inline-flex shrink-0 items-center px-1.5 text-[0.86em] font-semibold whitespace-nowrap ${className}`} style={{ background: tint(color, 18), color }} data-tag={tag.name}>
      {tag.name}
    </span>
  );
}

export function KitTopicRef({ value, href, look = "tag", onOpen, point, card }: { value: TopicRef; href: string; look?: TopicRefLook; onOpen?: (e: MouseEvent<HTMLAnchorElement>) => void; point?: string; card?: ReactNode }) {
  const gone = value.status === "dropped";
  const strike = gone ? "line-through" : "";
  const tag = topicTagOf(value.title, value.tag);
  // 有悬浮卡时不再给原生 title, 免得两层提示
  const common = { href, onClick: onOpen, "data-point": point, "data-ref-look": look, ...(card ? {} : { title: `${value.title} · ${TOPIC_STATUS_TEXT[value.status]}` }) };
  let face: ReactNode;
  if (look === "tag")
    face = (
      <a {...common} className={BLOCK}>
        <KitTopicTag tag={tag} />
        <span className="inline-flex min-w-0 items-center gap-1 py-px pr-1.5 pl-1">
          <StatusIcon value={value} />
          <span className={`aioa-topicref-title truncate font-medium ${gone ? "text-sem-text-muted line-through" : "text-sem-text"}`}>{topicShortTitle(value.title)}</span>
        </span>
      </a>
    );
  else if (look === "dot")
    face = (
      <a {...common} className={DOT}>
        <span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ background: topicTagColor(tag) }} />
        <span className="aioa-topicref-tag shrink-0 text-[0.86em] font-semibold" style={{ color: topicTagColor(tag) }}>
          {tag.name}
        </span>
        <span className={`aioa-topicref-title truncate font-medium ${gone ? "text-sem-text-muted line-through" : "text-sem-text"}`}>{topicShortTitle(value.title, 14)}</span>
        {value.status === "done" && <StatusIcon value={value} />}
      </a>
    );
  else if (look === "link")
    face = (
      <a {...common} className={`${LINK} ${TONE_OF[value.status]} ${strike}`}>
        <StatusIcon value={value} />
        议题#{value.id}
      </a>
    );
  else
    face = (
      <a {...common} className={PILL}>
        <StatusIcon value={value} />
        <span className={`font-medium ${gone ? "text-sem-text-muted line-through" : "text-sem-text"}`}>#{value.id}</span>
        {look === "pill" && <span className={`aioa-topicref-title truncate text-sem-text-muted ${strike}`}>{topicRefTitle(value.title)}</span>}
      </a>
    );
  if (!card) return face;
  return (
    <HoverCard openDelay={HOVER_OPEN_MS} closeDelay={80}>
      <HoverCardTrigger asChild>{face}</HoverCardTrigger>
      <HoverCardContent side="top" align="start" className="w-80 p-3 text-sm" data-testid="topicref-card">
        {card}
      </HoverCardContent>
    </HoverCard>
  );
}

/** 悬浮卡 (#1838): 分类, 状态, 所在群, 完整标题 (去类型前缀), 议题#号; body 是内容段 (由设置决定, 宿主给), actions 是按钮行。 */
export function KitTopicRefCard({ value, room, body, actions }: { value: TopicRef; room?: string; body?: ReactNode; actions?: ReactNode }) {
  const gone = value.status === "dropped";
  return (
    <div className="flex flex-col gap-1.5" data-topicref-card={value.id}>
      <div className="flex min-w-0 items-center gap-1.5">
        <KitTopicTag tag={topicTagOf(value.title, value.tag)} className="rounded py-px" />
        <span className={`inline-flex items-center gap-1 rounded bg-sem-muted px-1.5 py-px text-xs ${TONE_OF[value.status]}`}>
          <StatusIcon value={value} />
          {TOPIC_STATUS_TEXT[value.status]}
        </span>
        {room && <span className="ml-auto truncate text-xs text-sem-text-muted">{room}</span>}
      </div>
      <div className={`leading-snug font-semibold break-words ${gone ? "text-sem-text-muted line-through" : "text-sem-text"}`}>{topicFullTitle(value.title)}</div>
      <div className="text-xs text-sem-text-muted">议题#{value.id}</div>
      {body && <div className="mt-1 border-t border-dashed border-sem-border pt-2 text-xs leading-relaxed">{body}</div>}
      {actions && <div className="mt-1 flex items-center gap-2">{actions}</div>}
    </div>
  );
}
