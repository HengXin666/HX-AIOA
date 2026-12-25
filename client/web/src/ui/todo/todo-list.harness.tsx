import { TODO_CHIPS_VIEW, TODO_FLOW_VIEW, TODO_FOCUS_VIEW, TODO_LIST_VIEW, TODO_PLUGIN, type PluginView, type SlotReply } from "@hx-aioa/protocol";
import { TooltipProvider } from "@hx/ui/ui/tooltip";
import { useEffect, useState } from "react";
import FX from "../../../../../protocol/fixtures/plugin-view/todo-list.json";
import { mockApi, mockSignIn } from "../dev/harness";
import { KitBlock, KitText, KitToaster } from "../kit";
import { MessageSlot, MessageSlots } from "../pview/MessageSlot";
import { PluginView as View } from "../pview/PluginView";

// ?mock=todo-list: 待办精简列表 (space.panel), 接下来 (插件空间面板), 重点待办 (overview.card), 消息下挂的待办 (chat.message) 的截图入口 (#1311);
// 画服务端单测出的样例 protocol/fixtures/plugin-view/todo-list.json; 消息下方要 GITHUB_RUN_NUMBER>=701 起 vite (插槽按构建号放行); 动作只回一句提示
const VIEWS = FX as unknown as Record<"list" | "focus" | "chips" | "flow", PluginView>;
const BY_VIEW: Record<string, PluginView> = { [TODO_LIST_VIEW]: VIEWS.list, [TODO_FOCUS_VIEW]: VIEWS.focus, [TODO_CHIPS_VIEW]: VIEWS.chips, [TODO_FLOW_VIEW]: VIEWS.flow };
const CHIPS: SlotReply = { slot: "chat.message", items: [{ id: TODO_CHIPS_VIEW, slot: "chat.message", view: TODO_CHIPS_VIEW, title: "消息生出的待办", plugin: TODO_PLUGIN, view$: VIEWS.chips }] };
const MSGS = [
  { seq: 42, text: "把待办插件剩下的三处手写界面都迁成插件界面, 两端删手写", mine: true },
  { seq: 43, text: "收到, 已整理成 3 条待办 (上级 + 2 条子项)", mine: false },
  { seq: 57, text: "下周记得交电费", mine: true },
];

const Panel = ({ title, view }: { title: string; view: string }) => (
  <KitBlock title={title}>
    <View plugin={TODO_PLUGIN} view={view} bare opts={{ initial: BY_VIEW[view] }} />
  </KitBlock>
);

export default function TodoListHarness() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    mockApi({ id: "u1", name: "hx", display: "Heng_Xin", role: "owner", status: "active", created: 1 }, async (path, init) => {
      if (path.includes("/plugin-slot/")) return CHIPS;
      if (path.includes("/plugin-view/")) return init?.method === "POST" ? { toast: "已完成" } : (BY_VIEW[decodeURIComponent(path.split("/").at(-1) ?? "")] ?? { v: 1, nodes: [] });
      return { ok: true };
    });
    void mockSignIn().then(() => setReady(true));
  }, []);
  return (
    <TooltipProvider>
      {ready && (
        <div className="grid min-h-screen grid-cols-1 gap-4 p-4 xl:grid-cols-3">
          <Panel title="待办" view={TODO_LIST_VIEW} />
          <Panel title="重点待办" view={TODO_FOCUS_VIEW} />
          <KitBlock title="群聊: 消息下挂的待办">
            <MessageSlots channel="plugin-todo">
              {MSGS.map((m) => (
                <div key={m.seq} className="flex flex-col gap-1 py-1">
                  <div className={m.mine ? "self-end pr-10" : "pl-10"}>
                    <KitText>{m.text}</KitText>
                  </div>
                  <MessageSlot seq={m.seq} mine={m.mine} />
                </div>
              ))}
            </MessageSlots>
          </KitBlock>
          <div className="xl:col-span-3">
            <Panel title="接下来" view={TODO_FLOW_VIEW} />
          </div>
        </div>
      )}
      <KitToaster />
    </TooltipProvider>
  );
}
