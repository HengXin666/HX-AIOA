import type { CloudMessage, CloudMessageBlock } from "@hx-aioa/protocol";
import { Markdown, StatusPill, ToolCall, WorkingIndicator } from "@hx/ui/agent";
import type { ToolStatus } from "@hx/ui/agent";
import { Alert, AlertDescription } from "@hx/ui/ui/alert";
import { useEffect, useRef } from "react";
import { when } from "./util";

const TOOL_STATUS: Record<"running" | "done" | "error", ToolStatus> = { running: "running", done: "success", error: "error" };

function Block({ b, id, streaming }: { b: CloudMessageBlock; id: string; streaming?: boolean }) {
  switch (b.type) {
    case "markdown":
      return <Markdown streaming={streaming}>{b.text}</Markdown>;
    case "tool":
      return <ToolCall call={{ id, name: b.name, status: TOOL_STATUS[b.status], ...(b.summary ? { output: b.summary } : {}) }} />;
    case "status":
      // 正在工作中的实时动态 (思考 / 搜索 / 写作), 跟着云端变
      if (b.state === "working") return <WorkingIndicator label={b.text} />;
      return <StatusPill tone="muted">{b.text ? `${b.state} · ${b.text}` : b.state}</StatusPill>;
    case "error":
      return (
        <Alert variant="destructive">
          <AlertDescription>{b.text}</AlertDescription>
        </Alert>
      );
  }
}

function Bubble({ m, streaming }: { m: CloudMessage; streaming?: boolean }) {
  const mine = m.role === "user";
  const blocks: CloudMessageBlock[] = m.blocks.length ? m.blocks : [{ type: "markdown", text: m.text }];
  return (
    <div className={`flex flex-col gap-1 ${mine ? "items-end" : "items-start"}`}>
      <div
        className={`flex max-w-[min(48rem,92%)] min-w-0 flex-col gap-2 rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
          mine
            ? "rounded-br-md bg-sky-500/15 text-foreground ring-1 ring-sky-500/25 dark:bg-sky-400/[0.14] dark:ring-sky-400/20"
            : "rounded-bl-md bg-muted/70 text-foreground ring-1 ring-border dark:bg-white/[0.06] dark:ring-white/10"
        }`}
      >
        {mine ? <span className="whitespace-pre-wrap break-words">{m.text}</span> : blocks.map((b, i) => <Block key={i} b={b} id={`${m.id}.${i}`} streaming={streaming} />)}
      </div>
      <span className="px-1 text-[11px] text-muted-foreground">{when(m.createdAt)}</span>
    </div>
  );
}

// 气泡配色 (#187): 深色下 Agent 用浅一档的半透明底 + 细描边, 自己的用淡蓝, 都不刺眼也不和背景糊在一起
// 消息列表: 用户气泡只显示原文, Agent 按块渲染 (markdown, 工具卡, 状态, 错误); streaming 是直连事件流正在逐字的那条; 新消息到了滚到底
export function Messages({ list, waiting, streaming }: { list: CloudMessage[]; waiting: boolean; streaming?: string }) {
  const end = useRef<HTMLDivElement>(null);
  const tail = list[list.length - 1]?.text.length ?? 0;
  // 新版 Chromium 的 scrollIntoView 会返回 Promise, 不能当 effect 的返回值 (React 会把它当清理函数调用)
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [list.length, waiting, tail]);
  return (
    <div className="flex flex-col gap-3 p-4">
      {list.map((m) => (
        <Bubble key={m.id} m={m} streaming={m.id === streaming} />
      ))}
      {waiting && <WorkingIndicator />}
      <div ref={end} />
    </div>
  );
}
