import { agentAccess, type ChatMeta } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { ChevronRight, Plus } from "lucide-react";
import { useState } from "react";
import { agentBus } from "../../core/agent-bus";
import { AgentOnboard } from "../agent/AgentOnboard";
import { AgentRow } from "./AgentRow";
import { CLOUD_AGENT_LABEL } from "../../core/constants";

/**
 * 群资料里的群 Agent 列表 (主人可见, #185 #201): 点一行打开居中的 Agent 窗口 (接入步骤, 接入语, 重新接入, 设置, 数据);
 * "接入" 打开接入向导, 生成后直接转到那个窗口。侧栏里只列状态, 不做操作。
 */
export function AgentSettings({ meta, listening }: { meta: ChatMeta; listening: Set<string> }) {
  const [adding, setAdding] = useState(false);
  const ch = meta.channel;
  const list = meta.agents ?? [];
  const now = Date.now();

  return (
    <section className="flex flex-col gap-2">
      <h3 className="flex items-center justify-between text-xs font-medium text-muted-foreground">
        {CLOUD_AGENT_LABEL} ({list.length})
        <Button size="xs" variant="ghost" onClick={() => setAdding(true)}>
          <Plus />
          接入
        </Button>
      </h3>
      {list.map((a, i) => {
        const acc = agentAccess(a, now, listening.has(a.keyId), ch);
        const top = acc.issues.find((x) => x.level !== "info");
        return (
          <button
            key={a.sourceId}
            type="button"
            onClick={() => agentBus.emit({ channel: ch, keyId: a.keyId, sourceId: a.sourceId })}
            className="group flex flex-col rounded-lg text-left transition-colors hover:bg-muted/60"
            title="Agent 设置"
          >
            <span className="flex w-full items-center gap-1">
              <AgentRow a={a} index={i} listening={listening.has(a.keyId)} />
              <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
            </span>
            {top && <span className={`mx-1 mb-1.5 rounded-md px-2 py-1 text-xs ${top.level === "error" ? "bg-destructive/10 text-destructive" : "bg-warning/10 text-foreground"}`}>{top.title}</span>}
          </button>
        );
      })}
      {!list.length && <p className="text-xs text-muted-foreground">还没有 Agent。接入后它能读这个群并回复, 接入语原样发给它即可。</p>}
      <AgentOnboard channel={ch} open={adding} onClose={() => setAdding(false)} />
    </section>
  );
}
