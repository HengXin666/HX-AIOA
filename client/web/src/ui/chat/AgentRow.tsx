import { triggerView, type ChatAgent } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@hx/ui/ui/tooltip";
import { Eye } from "lucide-react";
import { AgentFace } from "./AgentFace";
import { agentStatus } from "./agent-status";

// 群资料里的一行 Agent (对照安卓 AgentsSection 的 AgentLine): 头像, 名字, 状态说明, 可读群数, 状态标签
export function AgentRow({ a, index, listening }: { a: ChatAgent; index: number; listening: boolean }) {
  const st = agentStatus(a, listening);
  // 定时的下一次与迟到 (对照安卓 AgentsSection 的卡片): 与设置页同一套推算
  const now = Date.now();
  const run = a.trigger ? triggerView(a.trigger, a.lastRun, now) : null;
  const next = run?.parsed && run.next ? `下次 ${new Date(run.next).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false })}` : "";
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-1 py-1.5">
      <AgentFace sourceId={a.sourceId} name={a.name} />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 truncate text-sm font-medium text-foreground">
          {a.name}
          {a.plugin && <span className="text-xs font-normal text-muted-foreground">插件</span>}
        </p>
        <p className="truncate text-xs text-muted-foreground">
          {run?.late ? <span className="text-destructive">未按时运行 · </span> : null}
          {st.line}
          {next ? ` · ${next}` : ""}
        </p>
      </div>
      {a.reads.length > 0 && (
        <span className="flex items-center gap-0.5 text-xs text-muted-foreground" title={`还能读 ${a.reads.length} 个群`}>
          <Eye className="size-3" />
          {a.reads.length}
        </span>
      )}
      <Tooltip>
        <TooltipTrigger asChild>
          <Badge variant="outline" dot={st.dot} className={st.note ? "ring-1 ring-warning/40" : ""}>
            {st.label}
          </Badge>
        </TooltipTrigger>
        <TooltipContent>{st.note ?? st.line}</TooltipContent>
      </Tooltip>
    </div>
  );
}
