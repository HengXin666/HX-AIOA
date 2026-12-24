import type { AgSubThread } from "@hx-aioa/protocol";
import type { AgentMessage, AgentPart } from "@hx/ui/agent";
import { useEffect, useState } from "react";
import type { HostConn } from "./conn";

// 打开的子智能体 (#179): 步骤由探针按 Claude Code 的记录现读 (hx agent/subthread), 探针不推这个; 打开时取一次, 父会话有新帧时再取 (至多每 2 秒一次) (#1169)
const SUB_GAP_MS = 2000;
// 父会话没动静 (子智能体闷头跑) 时的兜底, 只在还在跑且页面可见时; 探针推子智能体步骤后可去掉
const SUB_FALLBACK_MS = 30_000;

export function useSubThread(c: HostConn, sid: string, callId: string | null, running: boolean): AgentPart[] | null {
  const [parts, setParts] = useState<{ id: string; parts: AgentPart[] } | null>(null);
  useEffect(() => {
    if (!callId) return;
    let dead = false;
    let done = false;
    let last = 0;
    let wait = 0;
    const pull = () => {
      last = Date.now();
      c.hx<AgSubThread>("agent/subthread", { sid, callId })
        .then((r) => {
          if (dead) return;
          if (r.found) setParts({ id: callId, parts: (r.parts ?? []) as AgentPart[] });
          done = !running && r.found && !!r.finished;
        })
        .catch(() => undefined);
    };
    const nudge = () => {
      if (done || wait) return;
      const gap = SUB_GAP_MS - (Date.now() - last);
      if (gap <= 0) return pull();
      wait = window.setTimeout(() => ((wait = 0), pull()), gap);
    };
    let back = 0;
    const poll = () => {
      if (document.visibilityState === "visible" && !done) pull();
      arm();
    };
    const arm = () => void (back = done ? 0 : window.setTimeout(poll, SUB_FALLBACK_MS));
    pull();
    const off = c.session(sid).changed.on(nudge);
    arm();
    return () => {
      dead = true;
      off();
      window.clearTimeout(wait);
      window.clearTimeout(back);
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
