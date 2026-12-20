import { CARD_FOLD_POINT, convFold } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useState, type ReactNode } from "react";

// 内联对话的一段: 回复者头像, 名字 (· 时间), 内容; mine 是我 (或我这边的人) 说的
export type ConvSeg = { key: string; name: string; avatar: ReactNode; time?: string; mine?: boolean; body: ReactNode };

/**
 * 切点 ui.message.card.fold 的界面 (#861, core 是协议 convFold; Web 的 withPoint 属于 #578 P4, 落地时按这个 id 包上):
 * 一段对话按顺序画, 每段带回复者头像与名字; 默认只露最新一段, 上方 "展开前面 N 条", 展开后 "收起"; 开合只在本机状态, 不落库
 */
export function ConvView({ segs }: { segs: ConvSeg[] }) {
  const [open, setOpen] = useState(false);
  const f = convFold(segs.length, open);
  return (
    <div className="flex min-w-0 flex-col gap-2" data-point={CARD_FOLD_POINT} data-conv={open ? "open" : "fold"}>
      {f.toggle && (
        <Button type="button" size="xs" variant="ghost" className="self-start text-muted-foreground" aria-expanded={open} onClick={() => setOpen(!open)} data-conv-toggle="">
          {open ? <ChevronUp /> : <ChevronDown />}
          {f.toggle}
        </Button>
      )}
      {segs.slice(f.from).map((s) => (
        <div key={s.key} className="aioa-fade flex min-w-0 gap-2" data-conv-seg={s.mine ? "me" : "other"}>
          <span className="shrink-0 pt-0.5">{s.avatar}</span>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-xs text-muted-foreground">
              {s.name}
              {s.time && ` · ${s.time}`}
            </span>
            {s.body}
          </div>
        </div>
      ))}
    </div>
  );
}
