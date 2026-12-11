import { Card } from "@hx/ui/ui/card";
import type { PromptOption, TaskSnapshot, TaskState } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Progress } from "@hx/ui/ui/progress";
import { Activity, Bell, Ellipsis } from "lucide-react";
import { HARNESS } from "../../core/constants";
import { shortTime } from "../ChatList";
import { choicesOf, expiredOf, optionsOf } from "./task-opts";

export { ACT_APPROVE, ACT_REJECT, expiredOf, optionsOf } from "./task-opts";

type Dot = "warning" | "destructive" | "success" | "info" | "muted";
const PHASE: Record<TaskState, { label: string; dot: Dot }> = {
  running: { label: "运行中", dot: "info" },
  waiting: { label: "等待确认", dot: "warning" },
  done: { label: "完成", dot: "success" },
  failed: { label: "失败", dot: "destructive" },
  cancelled: { label: "已取消", dot: "muted" },
};

// onOption 的第二个参数: 要先二次确认 (群聊审批卡 "更多" 里的选项)
export type OnOption = (o: PromptOption, ask?: boolean) => void;

// 任务卡 (对照安卓 kit/TaskCard.kt): 等待确认时直接给选项, 危险操作由上层二次确认
// approval: 群聊输入框上方的审批卡 (对照安卓 ChatApprovalCard), 键排成 批准一次 / 拒绝 / 更多
export function TaskCard({ task, pending, onOption, approval }: { task: TaskSnapshot; pending?: string; onOption?: OnOption; approval?: boolean }) {
  const phase = PHASE[task.state] ?? PHASE.running;
  const waiting = task.state === "waiting";
  const expired = waiting && expiredOf(task);
  const result = task.result ?? task.error;
  return (
    <Card className="flex flex-col gap-2 p-3" data-task={task.id}>
      <div className="flex items-center gap-2 text-xs text-muted-foreground [&_svg]:size-3.5">
        {waiting ? <Bell /> : <Activity />}
        <span className="min-w-0 flex-1 truncate">{task.agent || HARNESS}</span>
        <span>{shortTime(task.updated)}</span>
      </div>
      <div className="flex items-start gap-2">
        <h4 className="min-w-0 flex-1 text-sm font-semibold break-words text-foreground">{task.title}</h4>
        <Badge variant="outline" dot={phase.dot}>
          {phase.label}
        </Badge>
      </div>
      {task.summary && <p className="text-sm break-words whitespace-pre-wrap text-muted-foreground">{task.summary}</p>}
      {task.state === "running" && typeof task.progress === "number" && <Progress value={task.progress * 100} />}
      {task.step && <p className="text-xs text-muted-foreground">{task.step}</p>}
      {waiting && task.prompt?.question && <p className="text-sm break-words text-foreground">{task.prompt.question}</p>}
      {waiting && task.prompt?.danger && <p className="text-xs text-destructive">危险操作, 提交前会再次确认</p>}
      {expired && <p className="text-xs text-warning">已超时, 无法再处理</p>}
      {waiting && !expired && onOption && approval && <ApprovalKeys task={task} pending={pending} onOption={onOption} />}
      {waiting && !expired && onOption && !approval && (
        <div className="flex flex-wrap gap-2">
          {optionsOf(task).map((o) => (
            <Button key={o.id} size="sm" variant={o.style === "danger" ? "destructive" : o.style === "primary" ? "default" : "outline"} disabled={pending !== undefined} onClick={() => onOption(o)}>
              {pending === o.id ? `${o.label}...` : o.label}
            </Button>
          ))}
        </div>
      )}
      {!waiting && result && <p className="text-xs break-words whitespace-pre-wrap text-muted-foreground">{result}</p>}
    </Card>
  );
}

// 主键只 "批准一次"; 更大的范围 (本会话都允许, 一直允许 ...) 只在 "更多" 里, 选了先确认
function ApprovalKeys({ task, pending, onOption }: { task: TaskSnapshot; pending?: string; onOption: OnOption }) {
  const c = choicesOf(task);
  const busy = pending !== undefined;
  return (
    <div className="flex items-center gap-2">
      {c.once && (
        <Button size="sm" disabled={busy} onClick={() => onOption(c.once!)} data-act="once">
          {pending === c.once.id ? `${c.onceLabel}...` : c.onceLabel}
        </Button>
      )}
      <Button size="sm" variant="outline" disabled={busy} onClick={() => onOption(c.deny)} data-act="deny">
        {pending === c.deny.id ? `${c.deny.label}...` : c.deny.label}
      </Button>
      {c.more.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="ghost" className="ml-auto" disabled={busy} data-act="more">
              <Ellipsis />
              更多
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {c.more.map((o) => (
              <DropdownMenuItem key={o.id} variant={o.style === "danger" ? "destructive" : "default"} onSelect={() => onOption(o, true)}>
                {o.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
