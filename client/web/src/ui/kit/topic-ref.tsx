import { TOPIC_STATUS_TEXT, topicRefTitle, type TopicRef, type TopicRefLook } from "@hx-aioa/protocol";
import type { MouseEvent } from "react";
import { TopicDoneIcon, TopicIcon } from "./agent-icon";
import { KIT_TEXT } from "./tone";

// 消息正文里 议题#号 (#1782, 安卓同名 KitTopicRef), 三种版式 (外观 → 议题引用, 默认胶囊):
// pill 胶囊 = 状态图标 + #号 + 标题; compact 紧凑 = 状态图标 + #号; link 文字链 = 状态图标 + 议题#号 带下划线, 颜色跟状态
// 进行中 info, 已结 success (topic-done), 放弃 弱色加删除线; 自己的气泡里跟气泡字色 (index.css .aioa-topicref); href 给议题页, 中键与 Ctrl 点开新标签页
const TONE = { open: KIT_TEXT.primary, done: KIT_TEXT.success, dropped: KIT_TEXT.muted } as const;
const PILL =
  "aioa-topicref mx-0.5 inline-flex max-w-full items-baseline gap-1 rounded-full border border-sem-border bg-sem-card px-1.5 align-baseline text-[0.92em] leading-snug no-underline hover:bg-sem-muted";
const LINK = "aioa-topicref inline-flex items-baseline gap-0.5 font-medium underline decoration-1 underline-offset-2 hover:opacity-80";

export function KitTopicRef({ value, href, look = "pill", onOpen, point }: { value: TopicRef; href: string; look?: TopicRefLook; onOpen?: (e: MouseEvent<HTMLAnchorElement>) => void; point?: string }) {
  const Icon = value.status === "done" ? TopicDoneIcon : TopicIcon;
  const gone = value.status === "dropped";
  const tone = TONE[value.status];
  const strike = gone ? "line-through" : "";
  const icon = <Icon aria-label={TOPIC_STATUS_TEXT[value.status]} className={`size-[1.05em] shrink-0 self-center ${tone}`} />;
  const common = { href, onClick: onOpen, "data-point": point, "data-ref-look": look, title: `${value.title} · ${TOPIC_STATUS_TEXT[value.status]}` };
  if (look === "link")
    return (
      <a {...common} className={`${LINK} ${tone} ${strike}`}>
        {icon}
        议题#{value.id}
      </a>
    );
  return (
    <a {...common} className={PILL}>
      {icon}
      <span className={`font-medium ${gone ? "text-sem-text-muted line-through" : "text-sem-text"}`}>#{value.id}</span>
      {look === "pill" && <span className={`aioa-topicref-title truncate text-sem-text-muted ${strike}`}>{topicRefTitle(value.title)}</span>}
    </a>
  );
}
