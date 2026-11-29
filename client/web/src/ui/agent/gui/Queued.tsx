import type { ContentBlock } from "../../../agentgui/types";
import { Button } from "@hx/ui/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@hx/ui/ui/tooltip";
import { CornerDownLeft, ListOrdered, X } from "lucide-react";

// 运行中发的消息 (对齐 t3code 的排队 / steer): 贴在输入框上方逐条列出, 可删除, 可 "立即发送" (打断这一轮, 它排到第一个先发)
const textOf = (b: ContentBlock[]) =>
  b
    .map((x) => (x.type === "text" ? x.text : x.type === "image" ? "[图片]" : x.type === "resource_link" ? `@${x.name}` : ""))
    .join(" ")
    .trim();

export function QueuedList({ items, onRemove, onSteer }: { items: ContentBlock[][]; onRemove: (i: number) => void; onSteer: (i: number) => void }) {
  if (!items.length) return null;
  return (
    <div data-slot="queued" className="mb-1.5 overflow-hidden rounded-xl border bg-card text-[13px]">
      <div className="flex items-center gap-1.5 border-b px-3 py-1.5 text-xs text-muted-foreground">
        <ListOrdered className="size-3.5" />
        <span>排队中 {items.length} 条, 这一轮结束后依次发出</span>
      </div>
      <ul>
        {items.map((b, i) => (
          <li key={i} className="flex items-center gap-2 px-3 py-1.5 [&+&]:border-t">
            <span className="w-4 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{i + 1}</span>
            <span className="min-w-0 flex-1 truncate" title={textOf(b)}>
              {textOf(b) || "(空)"}
            </span>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button size="xs" variant="ghost" onClick={() => onSteer(i)}>
                  <CornerDownLeft />
                  立即发送
                </Button>
              </TooltipTrigger>
              <TooltipContent>打断这一轮, 马上发这条</TooltipContent>
            </Tooltip>
            <Button size="icon-xs" variant="ghost" aria-label="移出排队" onClick={() => onRemove(i)}>
              <X />
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
