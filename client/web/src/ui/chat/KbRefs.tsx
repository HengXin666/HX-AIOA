import { KB_CHIP_LABEL, kbChips, kbHiddenText, type KbRef } from "@hx-aioa/protocol";
import { FileText } from "lucide-react";
import { Button } from "@hx/ui/ui/button";
import { NavLink } from "../../app/nav-link";
import { link } from "../../app/router";
import { topicHref } from "./topic/parts";

/**
 * 知识库引用 (#953 第三切片, 协议 kbChips): 气泡 / 回合卡下面一行。服务端核对过 ok 的议题画成可点的 "引用 · 标题", 点了打开议题; 群精选 (#971) 点了定位到那条消息 (href, 中键开新标签页);
 * 其余只一行弱提示 "另有 N 条引用不可见", 不露来源, id 与内容。正文不改, 没有 data.kb 的消息 (旧数据, 旧服务端) 什么都不画。安卓 KbRefView 同。
 */
export function KbRefLine({ refs }: { refs: readonly KbRef[] | undefined }) {
  const { shown, hidden } = kbChips(refs);
  if (!shown.length && !hidden) return null;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1" data-kb-refs="">
      {shown.map((c) => (
        <Button key={`${c.room}/${c.topic ?? `s${c.seq}`}`} asChild size="xs" variant="ghost" className="h-auto max-w-full gap-1 rounded-md bg-muted/50 px-2 py-0.5 text-[11px] font-normal text-muted-foreground hover:bg-muted hover:text-foreground">
          <NavLink href={c.topic !== undefined ? topicHref(c.room, c.topic) : link("chat", c.room, String(c.seq))} title={c.title} {...(c.topic !== undefined ? { "data-kb-topic": c.topic } : { "data-kb-pick": c.seq })}>
            <FileText className="size-3 shrink-0" aria-hidden />
            <span className="max-w-64 truncate">
              {KB_CHIP_LABEL} · {c.title}
            </span>
          </NavLink>
        </Button>
      ))}
      {hidden > 0 && (
        <span className="px-1 text-[11px] text-muted-foreground/70" data-kb-hidden={hidden}>
          {kbHiddenText(hidden)}
        </span>
      )}
    </div>
  );
}
