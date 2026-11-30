import { ContentWidth } from "./ContentWidth";
import { AssistantMessage, Conversation, Notice, TerminalOutput, terminalView, textOfParts, threadMessages, useAgentSession, type AgentMessage, type ToolViewProps, type ToolViews } from "@hx/ui/agent";
import { Button } from "@hx/ui/ui/button";
import { Empty, EmptyDescription, EmptyMedia, EmptyTitle } from "@hx/ui/ui/empty";
import { Spin } from "@hx/ui/ui/spin";
import { MessageSquareDashed } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { seqOfMessage, useCkpts } from "../../../agentgui/ckpt";
import { plainOutput } from "../../../agentgui/toAgent";
import { useTimelineFollow } from "./follow";
import { useGui } from "./ctx";
import { UserRow } from "./Rewind";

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
      .then((r) => live && setFull(plainOutput(r.content, (call.meta?.acp as { rawOutput?: unknown } | undefined)?.rawOutput)))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [conn, sid, call.id, running]); // eslint-disable-line react-hooks/exhaustive-deps
  return <TerminalOutput command={String(call.args?.command ?? "")} output={full ?? call.output ?? ""} running={running} />;
}

export const VIEWS: ToolViews = { bash: { ...terminalView, Body: LazyTerminal } };

type ListProps = { messages: AgentMessage[]; running: boolean; onRetry: (m: AgentMessage) => void; onEdit: (m: AgentMessage) => void; empty: ReactNode };
const FAR = 6;
// 每轮只留一处 "已处理 / 已停止": 以轮次头 (HX-UI TurnHeader: 用时 · 调用数, 点了折起) 为准,
// 结束后活动分组标题里的 "已处理 N 秒" 和轮次头下面再出的 "已停止" 提示藏掉 (没有轮次头时提示照常显示);
// 正文里已有错误原文时, 底部那条不带原因的 "这一轮出错了" 也藏掉 (输入框上方另有带重试的错误卡)
// HX-UI 的 AssistantMessage / ActivityGroup 加上对应开关后改成属性 (待提 HX-UI PR)
const ONE_TURN_TITLE =
  "[&_[data-slot=assistant-message]:not([data-status=streaming])_[data-slot=activity]>button>span:nth-child(2)]:hidden [&_[data-slot=assistant-message]:has(>[data-slot=turn-header])>[data-slot=notice]:not([data-kind=error])]:hidden [&_[data-slot=assistant-message]:has(>[data-slot=agent-parts]_[data-slot=notice][data-kind=error])>[data-slot=notice][data-kind=error]]:hidden";

// 同 HX-UI MessageList (只渲染主线程, 老消息 content-visibility, 更早的轮折起; 轮间距比它的 gap-6 紧), 用户消息多一个 "回到这一轮之前" (有快照的轮)
function MessageRows({ messages: all, running, onRetry, onEdit, empty }: ListProps) {
  const { conn, sid } = useGui();
  const { agents } = useAgentSession();
  const messages = useMemo(() => threadMessages(all, agents), [all, agents]);
  const users = messages.filter((m) => m.role === "user").length;
  const [bump, setBump] = useState(0);
  const ckpts = useCkpts(conn, sid, users, bump);
  if (!messages.length) return <>{empty}</>;
  let lastUser = -1;
  messages.forEach((m, i) => m.role === "user" && (lastUser = i));
  return (
    <div data-slot="message-list" className={`group/list flex flex-col gap-3 ${ONE_TURN_TITLE}`}>
      {messages.map((m, i) => {
        const style = i < messages.length - FAR ? { contentVisibility: "auto" as const, containIntrinsicSize: "auto 240px" } : undefined;
        const seq = m.role === "user" ? seqOfMessage(m.id) : null;
        return (
          <div key={m.id} style={style} className="group/item min-w-0">
            {m.role === "user" ? (
              <UserRow message={m} onEdit={onEdit} seq={seq !== null && ckpts.has(seq) ? seq : null} running={running} onDone={() => setBump((n) => n + 1)} />
            ) : m.role === "system" ? (
              <Notice kind="info" text={textOfParts(m.parts)} />
            ) : (
              <AssistantMessage message={m} onRetry={onRetry} defaultFolded={i < lastUser} />
            )}
          </div>
        );
      })}
    </div>
  );
}

type Props = {
  messages: AgentMessage[];
  running: boolean;
  loaded: boolean;
  canOlder: boolean;
  loadingOlder: boolean;
  onOlder: () => void;
  onRetry: () => void;
  footer: ReactNode;
};

// 对话区: HX-UI 会话示例的 Conversation + MessageList (贴底跟随, 活动分组, 思考, 工具视图); 只渲染最近若干轮, 往上翻页
export function Timeline({ messages, running, loaded, canOlder, loadingOlder, onOlder, onRetry, footer }: Props) {
  const { insert } = useGui();
  const edit = (m: AgentMessage) => insert(m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n"));
  // 重试只重发最后一轮; 更早的回答也有按钮 (组件统一给), 点了提示, 不误发最新一轮
  const last = [...messages].reverse().find((m) => m.role === "assistant")?.id;
  // 贴底跟随: 发出新消息回到底部, 输入区长高也贴底
  const root = useRef<HTMLDivElement>(null);
  const anchor = [...messages].reverse().find((m) => m.role === "user")?.id;
  useTimelineFollow(root, anchor);
  const retry = (m: AgentMessage) => (m.id === last ? onRetry() : toast.info("只能重试最后一轮。要重发更早的问题, 点那条消息的编辑放回输入框再发"));
  return (
    <ContentWidth className="flex min-h-0 min-w-0 flex-1 flex-col">
    <div ref={root} className="contents">
    <Conversation className="min-h-0 min-w-0 flex-1" contentClassName="max-w-[var(--ag-content-w)]" footer={footer}>
      {canOlder && (
        <Button variant="ghost" size="sm" className="mx-auto flex" onClick={onOlder} disabled={loadingOlder}>
          {loadingOlder ? "加载中" : "加载更早的对话"}
        </Button>
      )}
      {!loaded && messages.length === 0 ? (
        <Spin className="mx-auto mt-16" />
      ) : (
        <MessageRows
          messages={messages}
          running={running}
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
    </div>
    </ContentWidth>
  );
}
