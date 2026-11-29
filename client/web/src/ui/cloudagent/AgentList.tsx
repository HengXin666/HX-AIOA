import type { CloudAgent, CloudAgentWatch, CloudAgentWorkspace } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { BellRing, ChevronDown, ChevronRight, Pin, X } from "lucide-react";
import { useState } from "react";
import { statusTone, when } from "./util";

const byPin = (a: CloudAgent, b: CloudAgent) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0);

function AgentRow({ a, active, onPick }: { a: CloudAgent; active: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      onClick={onPick}
      className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-muted ${active ? "bg-muted" : ""}`}
    >
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1 text-sm text-foreground">
          {a.pinned && <Pin className="size-3 shrink-0 text-muted-foreground" />}
          <span className="truncate">{a.name}</span>
        </span>
        <span className="block truncate text-xs text-muted-foreground">{a.sessionTitle || "没有当前会话"}</span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-0.5">
        {a.status && (
          <Badge variant="outline" dot={statusTone(a.status)} live={statusTone(a.status) === "info"}>
            {a.status}
          </Badge>
        )}
        {a.lastActivityAt ? <span className="text-[11px] text-muted-foreground">{when(a.lastActivityAt)}</span> : null}
      </span>
    </button>
  );
}

// 分组 -> Agent; 分组可以收起, 置顶的排前面
export function AgentList({ ws, picked, onPick }: { ws: CloudAgentWorkspace; picked?: string; onPick: (a: CloudAgent) => void }) {
  const [shut, setShut] = useState<Record<string, boolean>>({});
  if (!ws.agents.length) return <p className="px-2 text-xs text-muted-foreground">这条接入下还没有 Agent</p>;
  return (
    <div className="flex flex-col gap-2">
      {ws.groups.map((g) => {
        const list = ws.agents.filter((a) => a.groupId === g.id).sort(byPin);
        if (!list.length) return null;
        const closed = shut[g.id] ?? Boolean(g.collapsed);
        return (
          <div key={g.id} className="flex flex-col">
            <button
              type="button"
              onClick={() => setShut({ ...shut, [g.id]: !closed })}
              className="flex items-center gap-1 px-1 py-1 text-xs font-medium text-muted-foreground [&_svg]:size-3.5"
            >
              {closed ? <ChevronRight /> : <ChevronDown />}
              <span className="flex-1 truncate text-left">{g.name}</span>
              <span>{list.length}</span>
            </button>
            {!closed && list.map((a) => <AgentRow key={a.id} a={a} active={a.id === picked} onPick={() => onPick(a)} />)}
          </div>
        );
      })}
    </div>
  );
}

// 服务端在盯的回复 (实时提醒): 回完会往插件群推一条, 这里可以取消
export function Watches({ list, onDrop }: { list: CloudAgentWatch[]; onDrop: (id: string) => void }) {
  if (!list.length) return null;
  return (
    <div className="flex flex-col gap-1">
      <span className="flex items-center gap-1 px-1 text-xs font-medium text-muted-foreground">
        <BellRing className="size-3.5" />
        在盯的回复 {list.length}
      </span>
      {list.map((w) => (
        <div key={w.id} className="flex items-center gap-2 rounded-md bg-muted/50 px-2 py-1">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs text-foreground">{w.agentName || w.agentId}</span>
            <span className="block truncate text-[11px] text-muted-foreground">{w.text}</span>
          </span>
          <Button size="icon-xs" variant="ghost" aria-label="不再盯这条" onClick={() => onDrop(w.id)}>
            <X />
          </Button>
        </div>
      ))}
    </div>
  );
}
