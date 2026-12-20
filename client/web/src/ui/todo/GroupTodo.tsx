import { link, nav } from "../../app/router";
import { chats, titleOf } from "../../core/chats";
import { PageHeader } from "../kit/Panes";
import { TodoBoard } from "./TodoBoard";

// 群里的 "待办" 页 (对照安卓群页的待办, #152): 本群看板, 可切到全部; 返回回到消息
export default function GroupTodo({ channel }: { channel: string }) {
  const meta = chats.meta(channel);
  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col">
      <PageHeader title={`${meta ? titleOf(meta) : channel} · 待办`} back={link("chat", channel)} />
      <TodoBoard channel={channel} onJump={(ch, seq) => nav("chat", ch, String(seq))} />
    </div>
  );
}
