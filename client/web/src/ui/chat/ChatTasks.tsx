import type { PromptOption, TaskSnapshot } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@hx/ui/ui/collapsible";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useState } from "react";
import { TaskCard } from "../agent/TaskCard";
import { CHAT_COLUMN } from "../chat-view/model";
import type { Rail } from "./chat-tasks";

// 群聊里的 Agent 任务 (#416 P0-5, 对照安卓 ChatWorkRail 与 TaskApproval)

// 页头下的工作轨: 哪个 Agent 在这个群做什么; 点一段跳到它的审批卡
export function ChatWorkRail({ rail, onPick }: { rail: Rail | null; onPick?: (id: string) => void }) {
  if (!rail) return null;
  return (
    <div className="flex items-center gap-3 overflow-hidden border-b border-border px-3 py-1.5 text-xs" data-slot="chat-work-rail" aria-label="Agent 在做什么">
      {rail.items.map((it) => (
        <Button key={it.id} size="xs" variant="ghost" className="min-w-0 shrink justify-start gap-1.5 font-normal" title={`${it.agent} · ${it.text}`} onClick={() => onPick?.(it.id)}>
          <Badge variant="outline" dot={it.waiting ? "warning" : "info"} live={!it.waiting}>
            {it.agent}
          </Badge>
          <span className="min-w-0 truncate text-muted-foreground">{it.text}</span>
          {it.progress !== undefined && <span className="shrink-0 text-foreground tabular-nums">{it.progress}%</span>}
        </Button>
      ))}
      {rail.more > 0 && <span className="shrink-0 text-muted-foreground">等 {rail.more} 个</span>}
    </div>
  );
}

// 输入框上方: 本群等你确认的任务卡; 一张直接放, 多张时只露最新一张, 其余折起来
export function ChatApprovals({ tasks, pending, notice, onOption }: { tasks: readonly TaskSnapshot[]; pending: Record<string, string>; notice?: string | null; onOption: (t: TaskSnapshot, o: PromptOption, ask?: boolean) => void }) {
  const [open, setOpen] = useState(false);
  if (!tasks.length) return null;
  const [first, ...rest] = tasks;
  const card = (t: TaskSnapshot) => <TaskCard key={t.id} task={t} pending={pending[t.id]} approval onOption={(o, ask) => onOption(t, o, ask)} />;
  return (
    <div className={`flex max-h-[45vh] flex-col gap-2 overflow-y-auto px-3 pb-2 ${CHAT_COLUMN}`} data-slot="chat-approvals">
      {notice && <p className="text-xs text-warning">{notice}</p>}
      {rest.length > 0 ? (
        <Collapsible open={open} onOpenChange={setOpen} className="flex flex-col gap-2">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="min-w-0 flex-1">{tasks.length} 个任务等你确认</span>
            <CollapsibleTrigger asChild>
              <Button size="xs" variant="ghost">
                {open ? <ChevronUp /> : <ChevronDown />}
                {open ? "收起" : `展开其余 ${rest.length} 个`}
              </Button>
            </CollapsibleTrigger>
          </div>
          {card(first!)}
          <CollapsibleContent className="flex flex-col gap-2">{rest.map(card)}</CollapsibleContent>
        </Collapsible>
      ) : (
        card(first!)
      )}
    </div>
  );
}
