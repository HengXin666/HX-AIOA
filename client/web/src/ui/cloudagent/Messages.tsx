import type { CloudMessage, CloudMessageBlock } from "@hx-aioa/protocol";
import { Markdown, StatusPill, ToolCall, WorkingIndicator } from "@hx/ui/agent";
import type { ToolStatus } from "@hx/ui/agent";
import { Alert, AlertDescription } from "@hx/ui/ui/alert";
import { useEffect, useRef } from "react";
import { when } from "./util";

const TOOL_STATUS: Record<"running" | "done" | "error", ToolStatus> = { running: "running", done: "success", error: "error" };

function Block({ b, id }: { b: CloudMessageBlock; id: string }) {
  switch (b.type) {
    case "markdown":
      return <Markdown>{b.text}</Markdown>;
    case "tool":
      return <ToolCall call={{ id, name: b.name, status: TOOL_STATUS[b.status], ...(b.summary ? { output: b.summary } : {}) }} />;
    case "status":
      return <StatusPill tone="muted">{b.text ? `${b.state} · ${b.text}` : b.state}</StatusPill>;
    case "error":
      return (
        <Alert variant="destructive">
          <AlertDescription>{b.text}</AlertDescription>
        </Alert>
      );
  }
}

function Bubble({ m }: { m: CloudMessage }) {
  const mine = m.role === "user";
  const blocks: CloudMessageBlock[] = m.blocks.length ? m.blocks : [{ type: "markdown", text: m.text }];
  return (
    <div className={`flex flex-col gap-1 ${mine ? "items-end" : "items-start"}`}>
      <div
        className={`flex max-w-[min(48rem,92%)] min-w-0 flex-col gap-2 rounded-xl px-3 py-2 text-sm ${
          mine ? "bg-primary text-primary-foreground" : "bg-card text-card-foreground"
        }`}
      >
        {mine ? <span className="whitespace-pre-wrap break-words">{m.text}</span> : blocks.map((b, i) => <Block key={i} b={b} id={`${m.id}.${i}`} />)}
      </div>
      <span className="px-1 text-[11px] text-muted-foreground">{when(m.createdAt)}</span>
    </div>
  );
}

// 消息列表: 用户气泡只显示原文, Agent 按块渲染 (markdown, 工具卡, 状态, 错误); 新消息到了滚到底
export function Messages({ list, waiting }: { list: CloudMessage[]; waiting: boolean }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => end.current?.scrollIntoView({ block: "end" }), [list.length, waiting]);
  return (
    <div className="flex flex-col gap-3 p-4">
      {list.map((m) => (
        <Bubble key={m.id} m={m} />
      ))}
      {waiting && <WorkingIndicator />}
      <div ref={end} />
    </div>
  );
}
