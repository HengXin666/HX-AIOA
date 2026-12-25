import { link } from "../../app/router";
import { chats, titleOf } from "../../core/chats";
import { PageHeader } from "../kit/Panes";
import { TodoBoardHost } from "./TodoBoardHost";

// 群里的 "待办" 页 (对照安卓群页的待办, #152): 待办插件的看板 (#1309), 范围 本群 / 全部 在看板里切; 返回回到消息
export default function GroupTodo({ channel }: { channel: string }) {
  const meta = chats.meta(channel);
  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col">
      <PageHeader title={`${meta ? titleOf(meta) : channel} · 待办`} back={link("chat", channel)} />
      <TodoBoardHost channel={channel} />
    </div>
  );
}
