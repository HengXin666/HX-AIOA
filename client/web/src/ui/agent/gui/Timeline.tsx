import { ContentWidth } from "./ContentWidth";
import { Conversation, MessageList, TerminalOutput, terminalView, threadMessages, useAgentSession, type AgentMessage, type ToolViewProps, type ToolViews } from "@hx/ui/agent";
import { Button } from "@hx/ui/ui/button";
import { Empty, EmptyDescription, EmptyMedia, EmptyTitle } from "@hx/ui/ui/empty";
import { Spin } from "@hx/ui/ui/spin";
import { MessageSquareDashed } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { kitToast } from "../../kit/feedback";
import { seqOfMessage, TXT_CKPT_BUSY, useCkpts } from "../../../agentgui/ckpt";
import { FOLLOW_END_BAND } from "../../../agentgui/timeline-const";
import { plainOutput } from "../../../agentgui/toAgent";
import { useGui } from "./ctx";
import { RewindAction, RewindDialog } from "./Rewind";
import { ORCH_LIST_CLASS, ORCH_VIEWS } from "./Orch";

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

// 编排 (#192): spawn_agent 画成子 Agent 卡片, 回流消息画成 "子 Agent 结果"
export const VIEWS: ToolViews = { bash: { ...terminalView, Body: LazyTerminal }, ...ORCH_VIEWS };

type ListProps = { messages: AgentMessage[]; running: boolean; onRetry: (m: AgentMessage) => void; onEdit: (m: AgentMessage) => void; empty: ReactNode };

// HX-UI MessageList (只渲染主线程, 老消息 content-visibility, 更早的轮折起); 轮间距比它的 gap-6 紧;
// singleTitle: 每轮只留轮次头 "已处理 n 秒 · n 次调用" / "已停止", 分组与底部提示不重复;
// userActions: 有快照的用户消息在复制, 编辑旁边多一个 "回到这一轮之前"
function MessageRows({ messages, running, onRetry, onEdit, empty }: ListProps) {
  const { conn, sid, cmd } = useGui();
  const { agents } = useAgentSession();
  const userMsgs = useMemo(() => threadMessages(messages, agents).filter((m) => m.role === "user"), [messages, agents]);
  const users = userMsgs.length;
  const [bump, setBump] = useState(0);
  const ckpts = useCkpts(conn, sid, users, bump);
  // mod+z (t3code thread.undo): 撤销最后一轮 = 回到最后一条有快照的用户消息之前
  const [undo, setUndo] = useState<number | null>(null);
  useEffect(
    () =>
      cmd.on((k) => {
        if (k !== "thread.undo") return;
        if (running) return void kitToast.info(TXT_CKPT_BUSY);
        const seq = [...userMsgs].reverse().map((m) => seqOfMessage(m.id)).find((s) => s !== null && ckpts.has(s));
        if (seq == null) return void kitToast.info("没有能撤销的一轮 (没有快照)");
        setUndo(seq);
      }),
    [cmd, running, userMsgs, ckpts],
  );
  // 引用不变时生成中老的用户消息不重画 (UserMessage 是 memo)
  const rewind = useCallback(
    (m: AgentMessage) => {
      const seq = seqOfMessage(m.id);
      return seq !== null && ckpts.has(seq) ? <RewindAction seq={seq} running={running} onDone={() => setBump((n) => n + 1)} /> : null;
    },
    [ckpts, running],
  );
  return (
    <>
      <MessageList messages={messages} onRetry={onRetry} onEdit={onEdit} userActions={rewind} singleTitle empty={empty} className={`gap-3 ${ORCH_LIST_CLASS}`} />
      {undo !== null && <RewindDialog seq={undo} open onOpenChange={(v) => !v && setUndo(null)} onDone={() => (setUndo(null), setBump((n) => n + 1))} />}
    </>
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
  // 贴底跟随 (HX-UI Conversation): 发出新消息 (最后一条用户消息变了) 回到底部; 输入区长高 (审批卡, 状态条) 也贴底; 离底 FOLLOW_END_BAND 内算在底部
  const anchor = [...messages].reverse().find((m) => m.role === "user")?.id;
  const retry = (m: AgentMessage) => (m.id === last ? onRetry() : kitToast.info("只能重试最后一轮。要重发更早的问题, 点那条消息的编辑放回输入框再发"));
  return (
    <ContentWidth className="flex min-h-0 min-w-0 flex-1 flex-col">
    <Conversation className="min-h-0 min-w-0 flex-1" contentClassName="max-w-[var(--ag-content-w)]" footer={footer} followEnd={anchor} endBand={FOLLOW_END_BAND}>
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
    </ContentWidth>
  );
}
