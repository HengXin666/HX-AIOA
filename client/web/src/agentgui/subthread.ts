import type { AgSubThread } from "@hx-aioa/protocol";
import type { AgentMessage, AgentPart } from "@hx/ui/agent";
import { useEffect, useState } from "react";
import type { HostConn } from "./conn";

// 打开的子智能体: 向探针要 Claude Code 记下的子智能体步骤 (hx agent/subthread), 还在跑时每 2 秒再取一次 (#179)
const SUB_POLL_MS = 2000;

export function useSubThread(c: HostConn, sid: string, callId: string | null, running: boolean): AgentPart[] | null {
  const [parts, setParts] = useState<{ id: string; parts: AgentPart[] } | null>(null);
  useEffect(() => {
    if (!callId) return;
    let dead = false;
    let timer = 0;
    const pull = () =>
      c
        .hx<AgSubThread>("agent/subthread", { sid, callId })
        .then((r) => {
          if (dead) return;
          if (r.found) setParts({ id: callId, parts: (r.parts ?? []) as AgentPart[] });
          if (running || !r.found || !r.finished) timer = window.setTimeout(pull, SUB_POLL_MS);
        })
        .catch(() => undefined);
    void pull();
    return () => {
      dead = true;
      window.clearTimeout(timer);
    };
  }, [c, sid, callId, running]);
  return parts && parts.id === callId ? parts.parts : null;
}

// 把取到的步骤挂进派它的那次调用的 children: 编排块的泳道 / 卡片与 AgentThread 都从这里读
export function withSubParts(messages: AgentMessage[], callId: string | null, parts: AgentPart[] | null): AgentMessage[] {
  if (!callId || !parts?.length) return messages;
  return messages.map((m) =>
    m.role !== "assistant" || !m.parts.some((p) => p.type === "tool" && p.call.id === callId)
      ? m
      : { ...m, parts: m.parts.map((p) => (p.type === "tool" && p.call.id === callId ? { ...p, call: { ...p.call, children: parts } } : p)) },
  );
}
