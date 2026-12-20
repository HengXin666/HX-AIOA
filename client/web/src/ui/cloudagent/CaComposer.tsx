import { Button } from "@hx/ui/ui/button";
import { Paperclip, Square } from "lucide-react";
import { kitToast } from "../kit/feedback";
import { ChatInput, useDraft } from "../chat-view";
import { quoteLabel, type CaQuote } from "./chatRows";
import { TXT_CA_NO_UPLOAD, TXT_CA_STOPPING, TXT_CA_WAITING } from "./constants";
import { HxoaLink } from "./HxoaLink";

// 草稿按 接入|账号|会话 存本地 (同群聊的 aioa.draft.<群>)
const DRAFT = "aioa.cadraft.";

type Props = {
  // 接入|账号|会话; 换会话时由父组件用 key 重建
  draftKey: string;
  gateway: string;
  accountId: string;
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
 * 云 Agent 特有: 运行中照样能发 (插话); 输入框空时发送键换成停止键; 下方一排是工作区授权 (hxoa, #749)。
 * 附件: 上游 REST 不收附件, + 菜单里的 "上传附件" 只提示 "云端暂不支持上传" (与安卓一致)。
 */
export function CaComposer({ draftKey, gateway, accountId, agent, session, reply, onClearReply, busy, stopping, onStop, onSend }: Props) {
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
          <Button size="icon" variant="outline" aria-label="停止" title="停止" disabled={stopping} onClick={onStop} className="mb-0.5 size-8 shrink-0 rounded-full">
            <Square className="fill-current" />
          </Button>
        ) : undefined
      }
      extras={[{ id: "attach", label: "上传附件", icon: <Paperclip />, run: () => kitToast(TXT_CA_NO_UPLOAD) }]}
      toolbar={<HxoaLink gateway={gateway} accountId={accountId} agent={agent} onPrompt={(p) => setDraft(draft ? `${draft}\n\n${p}` : p)} />}
    />
  );
}
