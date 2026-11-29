import { Button } from "@hx/ui/ui/button";
import { Kbd } from "@hx/ui/ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@hx/ui/ui/tooltip";
import { CornerDownLeft, ListOrdered, Pencil, X } from "lucide-react";
import { textOf } from "../../../agentgui/queue";
import type { ContentBlock } from "../../../agentgui/types";

// 运行中发的消息 (对齐 t3code 的排队 / steer): 贴在输入框上方逐条列出;
// 插话 (Agent 支持时不打断, 否则打断后先发它), 编辑 (放回输入框), 移出
type Props = { items: ContentBlock[][]; steer: boolean; onRemove: (i: number) => void; onSteer: (i: number) => void; onEdit: (i: number) => void };

export function QueuedList({ items, steer, onRemove, onSteer, onEdit }: Props) {
  if (!items.length) return null;
  return (
    <div data-slot="queued" className="mb-1.5 overflow-hidden rounded-xl border bg-card text-[13px]">
      <div className="flex items-center gap-1.5 border-b px-3 py-1.5 text-xs text-muted-foreground">
        <ListOrdered className="size-3.5" />
        <span className="flex-1">排队中 {items.length} 条, 这一轮结束后依次发出</span>
        <span className="hidden items-center gap-1 md:flex">
          <Kbd>Alt ↑</Kbd> 编辑 <Kbd>Ctrl Shift ⏎</Kbd> 插话
        </span>
      </div>
      <ul>
        {items.map((b, i) => (
          <li key={i} className="group/q flex items-center gap-2 px-3 py-1.5 [&+&]:border-t">
            <span className="w-4 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{i + 1}</span>
            <button type="button" className="min-w-0 flex-1 truncate text-left hover:text-foreground" title="点一下放回输入框编辑" onClick={() => onEdit(i)}>
              {textOf(b) || "(空)"}
            </button>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button size="xs" variant="ghost" onClick={() => onSteer(i)}>
                  <CornerDownLeft />
                  插话
                </Button>
              </TooltipTrigger>
              <TooltipContent>{steer ? "不打断, 直接塞进这一轮" : "这个 Agent 不支持插话: 先停下这一轮, 再马上发这条"}</TooltipContent>
            </Tooltip>
            <Button size="icon-xs" variant="ghost" aria-label="编辑" onClick={() => onEdit(i)}>
              <Pencil />
            </Button>
            <Button size="icon-xs" variant="ghost" aria-label="移出排队" onClick={() => onRemove(i)}>
              <X />
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
