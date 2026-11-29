import { ContentWidth } from "./ContentWidth";
import { Conversation, MessageList, TerminalOutput, terminalView, type AgentMessage, type ToolViewProps, type ToolViews } from "@hx/ui/agent";
import { Button } from "@hx/ui/ui/button";
import { Empty, EmptyDescription, EmptyMedia, EmptyTitle } from "@hx/ui/ui/empty";
import { Spin } from "@hx/ui/ui/spin";
import { MessageSquareDashed } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { useGui } from "./ctx";

// 命令的完整输出只在展开时向探针要 (tool/output), 流里的片段先顶着
function LazyTerminal({ call }: ToolViewProps) {
  const { conn, sid } = useGui();
  const [full, setFull] = useState<string | null>(null);
  const running = call.status === "running";
  useEffect(() => {
    if (running) return;
    let live = true;
    conn
      .hx<{ content: unknown }>("tool/output", { sid, toolCallId: call.id })
      .then((r) => live && setFull(typeof r.content === "string" ? r.content : JSON.stringify(r.content, null, 2)))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [conn, sid, call.id, running]);
  return <TerminalOutput command={String(call.args?.command ?? "")} output={full ?? call.output ?? ""} running={running} />;
}

export const VIEWS: ToolViews = { bash: { ...terminalView, Body: LazyTerminal } };

type Props = {
  messages: AgentMessage[];
  loaded: boolean;
  canOlder: boolean;
  loadingOlder: boolean;
  onOlder: () => void;
  onRetry: () => void;
  footer: ReactNode;
};

// 对话区: HX-UI 会话示例的 Conversation + MessageList (贴底跟随, 活动分组, 思考, 工具视图); 只渲染最近若干轮, 往上翻页
export function Timeline({ messages, loaded, canOlder, loadingOlder, onOlder, onRetry, footer }: Props) {
  const { insert } = useGui();
  const edit = (m: AgentMessage) => insert(m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n"));
  // 重试只重发最后一轮; 更早的回答也有按钮 (组件统一给), 点了提示, 不误发最新一轮
  const last = [...messages].reverse().find((m) => m.role === "assistant")?.id;
  const retry = (m: AgentMessage) => (m.id === last ? onRetry() : toast.info("只能重试最后一轮。要重发更早的问题, 点那条消息的编辑放回输入框再发"));
  return (
    <ContentWidth className="flex min-h-0 min-w-0 flex-1 flex-col">
    <Conversation className="min-h-0 min-w-0 flex-1" contentClassName="max-w-[var(--ag-content-w)]" footer={footer}>
      {canOlder && (
        <Button variant="ghost" size="sm" className="mx-auto flex" onClick={onOlder} disabled={loadingOlder}>
          {loadingOlder ? "加载中" : "加载更早的对话"}
        </Button>
      )}
      {!loaded && messages.length === 0 ? (
        <Spin className="mx-auto mt-16" />
      ) : (
        <MessageList
          messages={messages}
          onEdit={edit}
          onRetry={retry}
          empty={
            <Empty size="compact" animate="rise" className="mt-24">
              <EmptyMedia variant="icon">
                <MessageSquareDashed />
              </EmptyMedia>
              <EmptyTitle>还没有消息</EmptyTitle>
              <EmptyDescription>在下面说点什么, / 看命令, @ 引用文件</EmptyDescription>
            </Empty>
          }
        />
      )}
    </Conversation>
    </ContentWidth>
  );
}
