import { TODO_BOARD_VIEW, TODO_PLUGIN, isInAppHref, todoItemPath, type TodoItemRef } from "@hx-aioa/protocol";
import type { Todo } from "../../core/todos";
import { KitOverlay } from "../kit";
import { FlowOpenCtx, OpenCtx } from "../pview/ctx";
import { PluginView } from "../pview/PluginView";

/**
 * 待办详情与编辑 (#1310): 内容是待办插件出的插件界面 (借看板的 app.page 挂载, ctx.path = todo/<群>/<id>), 宿主只给抽屉外框;
 * 里面点前置, 子项等待办行换成那一条 (切点 ui.todo.flow.open 同看板), 站内链接 (来源消息) 跳走时关掉抽屉。
 */
export function TodoItemSheet({ at, byUid, onOpen, onClose }: { at: TodoItemRef; byUid: Map<string, Todo>; onOpen: (t: Todo) => void; onClose: () => void }) {
  const ctx = { path: todoItemPath(at) };
  const flowOpen = (id: string) => {
    const t = byUid.get(id);
    if (t) onOpen(t);
    return Boolean(t);
  };
  const linkOpen = (l: { kind: "link" | "image"; url: string }) => {
    if (l.kind === "link" && isInAppHref(l.url)) onClose();
    return false;
  };
  return (
    <KitOverlay open onClose={onClose} kind="drawer" title={at.fresh ? "新建待办" : "待办"}>
      <FlowOpenCtx.Provider value={flowOpen}>
        <OpenCtx.Provider value={linkOpen}>
          <PluginView plugin={TODO_PLUGIN} view={TODO_BOARD_VIEW} bare opts={{ slot: "app.page", ctx }} />
        </OpenCtx.Provider>
      </FlowOpenCtx.Provider>
    </KitOverlay>
  );
}
