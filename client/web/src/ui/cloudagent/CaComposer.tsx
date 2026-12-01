import { Button } from "@hx/ui/ui/button";
import { Paperclip, Square } from "lucide-react";
import { toast } from "sonner";
import { ChatInput, useDraft } from "../chat-view";
import { quoteLabel, type CaQuote } from "./chatRows";
import { TXT_CA_NO_UPLOAD, TXT_CA_STOPPING, TXT_CA_WAITING } from "./constants";
import { HxoaLink } from "./HxoaLink";

// 草稿按 接入|账号|会话 存本地 (同群聊的 aioa.draft.<群>)
const DRAFT = "aioa.cadraft.";

type Props = {
  // 接入|账号|会话; 换会话时由父组件用 key 重建
  draftKey: string;
  agent: string;
  session: string;
  reply: CaQuote | null;
  onClearReply: () => void;
  // Agent 在跑 (本地在等, 逐字中, 或云端说在忙)
  busy: boolean;
  stopping: boolean;
  onStop: () => void;
  onSend: (text: string) => void;
};

/**
 * 云 Agent 的输入框: 群聊同款 (chat-view/ChatInput: 引用条, Enter 发送, Shift+Enter 换行, Esc 取消引用, 草稿存本地)。
 * 云 Agent 特有: 运行中照样能发 (插话); 输入框空时发送键换成停止键; 下方一排是本机工作区 (hxoa)。
 * 附件: 上游 REST 不收附件, 按钮置灰, 点了提示 "云端暂不支持上传" (与安卓一致)。
 */
export function CaComposer({ draftKey, agent, session, reply, onClearReply, busy, stopping, onStop, onSend }: Props) {
  const [draft, setDraft] = useDraft(DRAFT + draftKey);
  const idle = !draft.trim();
  const send = () => {
    const t = draft.trim();
    if (!t || !session) return;
    onSend(t);
    setDraft("");
    onClearReply();
  };
  const stopKey = (busy || stopping) && idle;
  return (
    <ChatInput
      value={draft}
      onValueChange={setDraft}
      onSend={send}
      quote={reply && `引用 ${quoteLabel(reply)}`}
      onClearQuote={onClearReply}
      placeholder={!session ? "先选一个会话" : stopKey ? (stopping ? TXT_CA_STOPPING : TXT_CA_WAITING) : `发给 ${agent} (Enter 发送, Shift+Enter 换行)`}
      action={
        stopKey ? (
          <Button size="icon" variant="outline" aria-label="停止" title="停止" disabled={stopping} onClick={onStop}>
            <Square />
          </Button>
        ) : undefined
      }
      toolbar={
        <div className="flex items-center gap-2">
          {/* 置灰但仍可点 (disabled 的按钮收不到点击, 就没法提示原因) */}
          <Button size="icon-sm" variant="ghost" aria-label="上传附件" aria-disabled title={TXT_CA_NO_UPLOAD} className="opacity-50" onClick={() => toast(TXT_CA_NO_UPLOAD)}>
            <Paperclip />
          </Button>
          <HxoaLink agent={agent} onPrompt={(p) => setDraft(draft ? `${draft}\n\n${p}` : p)} />
        </div>
      }
    />
  );
}
