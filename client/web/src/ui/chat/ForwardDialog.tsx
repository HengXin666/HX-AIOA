import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@hx/ui/ui/command";
import { kitToast } from "../kit/feedback";
import { useChats } from "../../app/hooks";
import { chats, titleOf, type Message } from "../../core/chats";
import { forward, forwardBundle } from "../../core/msg-actions";
import { KitAvatar } from "../kit";

export type ForwardMode = "each" | "bundle";
// send: 自定义投递 (云 Agent 的消息不在群里, 没有 seq, 按正文转发); 不给时按群消息逐条 / 合并转发
type Props = { items: Message[]; mode: ForwardMode; from: string; onClose: (done: boolean) => void; send?: (channel: string) => boolean; count?: number };

// 转发到: 选一个会话 (对照安卓 ch-forward), 逐条或合并; 邮件群不收转发
export default function ForwardDialog({ items, mode, from, onClose, send, count = items.length }: Props) {
  useChats();
  const pick = (channel: string) => {
    const ok = send ? send(channel) : mode === "bundle" ? forwardBundle(items, from, channel) : forward(items, channel);
    if (!ok) return void kitToast.error("未连接服务端, 没有转发");
    const meta = chats.meta(channel);
    kitToast.success(`已转发到 ${meta ? titleOf(meta) : channel}`);
    onClose(true);
  };
  const title = mode === "bundle" ? `合并转发 ${count} 条` : count > 1 ? `逐条转发 ${count} 条` : "转发";
  return (
    <CommandDialog open onOpenChange={(o) => !o && onClose(false)} title={title} description="选择会话">
      <CommandInput placeholder={`${title}到...`} />
      <CommandList>
        <CommandEmpty>没有匹配的会话</CommandEmpty>
        <CommandGroup heading={title}>
          {chats
            .ordered()
            .filter((c) => c.view !== "mail")
            .map((c) => (
              <CommandItem key={c.channel} value={`${titleOf(c)} ${c.channel}`} onSelect={() => pick(c.channel)}>
                <KitAvatar face={{ kind: "chat", channel: c.channel, photo: c.avatar }} name={titleOf(c)} size="sm" />
                {titleOf(c)}
              </CommandItem>
            ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
