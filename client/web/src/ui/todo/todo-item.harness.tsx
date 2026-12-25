import { PATH_SHARES, TODO_PLUGIN, type PluginView } from "@hx-aioa/protocol";
import { TooltipProvider } from "@hx/ui/ui/tooltip";
import { useEffect, useState } from "react";
import FX from "../../../../../protocol/fixtures/plugin-view/todo-item.json";
import { mockApi, mockSignIn } from "../dev/harness";
import { KitToaster } from "../kit";
import { TodoItemSheet } from "./TodoItemSheet";

// ?mock=todo-item: 待办详情与编辑 (#1310) 的截图入口, 抽屉里画服务端单测出的样例 (protocol/fixtures/plugin-view/todo-item.json);
// &view=detail (默认) | edit | fresh; 动作只回一句提示
const VIEWS = FX as unknown as Record<string, PluginView>;

export default function TodoItemHarness() {
  const view = new URLSearchParams(location.search).get("view") ?? "detail";
  const [ready, setReady] = useState(false);
  useEffect(() => {
    mockApi({ id: "u1", name: "hx", display: "Heng_Xin", role: "owner", status: "active", created: 1 }, async (path, init) => {
      if (path.endsWith(PATH_SHARES)) return { in: [], out: [] };
      if (path.includes("/plugin-view/")) return init?.method === "POST" ? { toast: "已保存" } : (VIEWS[view] ?? VIEWS.detail);
      if (path.includes(`/pdata/${TODO_PLUGIN}/`)) return init?.method ? { ok: true } : { items: [], rev: 0, more: false };
      return { ok: true };
    });
    void mockSignIn().then(() => setReady(true));
  }, [view]);
  return (
    <TooltipProvider>
      {ready && <TodoItemSheet at={{ channel: "plugin-todo", id: view === "fresh" ? "m-new" : "a", ...(view === "fresh" ? { fresh: true } : {}) }} byUid={new Map()} onOpen={() => undefined} onClose={() => undefined} />}
      <KitToaster />
    </TooltipProvider>
  );
}
