import { Button } from "@hx/ui/ui/button";
import { TODO_BOARD_VIEW, TODO_PLUGIN, TODO_SHARE_AREA, todoBoardPath, type SlotId } from "@hx-aioa/protocol";
import { Plus, Share2 } from "lucide-react";
import { useMemo } from "react";
import { shares } from "../../core/shares";
import { todos, type Todo } from "../../core/todos";
import { FlowOpenCtx } from "../pview/ctx";
import { PluginView } from "../pview/PluginView";
import { useTodoDetail, useTodos } from "./actions";
import { homeGroup } from "./model";
import { uid } from "./tree";

export const POINT_TODO_FLOW_OPEN = "ui.todo.flow.open";

/**
 * 切点 ui.todo.flow.open 的 core: 实现 (#1160): 看板与详情里点一行; 入参: 行 id (群:待办 id), 本账号的待办;
 * 结果: 认出的待办交给 open (打开现有详情) 并返回 true, 认不出返回 false 交回插件的 open 动作。插件可改成打开别的详情。
 */
export function todoFlowOpen(id: string, byUid: Map<string, Todo>, open: (t: Todo) => void): boolean {
  const t = byUid.get(id);
  if (!t) return false;
  open(t);
  return true;
}

/**
 * 待办看板的宿主 (#1309): 看板本身是待办插件出的插件界面 (看法, 筛选, 来源都在里面), 总览与群里经 app.page (群里 ctx.path = chat/<群>), 待办空间经 space.panel;
 * 宿主只补顶上的 新建 (完整编辑) 与 共享, 点行或卡片打开现有的待办详情 (切点 ui.todo.flow.open)。
 */
export function TodoBoardHost({ channel, slot = "app.page" }: { channel?: string; slot?: Extract<SlotId, "app.page" | "space.panel"> }) {
  const all = useTodos();
  const [open, add, detail] = useTodoDetail();
  const byUid = useMemo(() => new Map(all.map((t) => [uid(t), t])), [all]);
  const ctx: Record<string, string> = slot === "app.page" && channel ? { path: todoBoardPath(channel) } : {};
  return (
    <FlowOpenCtx.Provider value={(id) => todoFlowOpen(id, byUid, open)}>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-6">
        <div className="flex items-center justify-end gap-1 py-2">
          {!channel && (
            <Button size="xs" variant="ghost" onClick={() => shares.open({ plugin: TODO_PLUGIN, type: TODO_SHARE_AREA })}>
              <Share2 />
              共享
            </Button>
          )}
          {!todos.ro && (
            <Button size="xs" onClick={() => add(channel ?? homeGroup(all))}>
              <Plus />
              新建
            </Button>
          )}
        </div>
        <PluginView plugin={TODO_PLUGIN} view={TODO_BOARD_VIEW} bare opts={{ slot, ctx }} />
      </div>
      {detail}
    </FlowOpenCtx.Provider>
  );
}
