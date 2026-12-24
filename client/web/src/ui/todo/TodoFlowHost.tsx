import { Button } from "@hx/ui/ui/button";
import { Maximize2, Plus } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { nav } from "../../app/router";
import { todos, type Todo } from "../../core/todos";
import { FlowOpenCtx } from "../pview/ctx";
import { useTodoDetail, useTodos } from "./actions";
import { homeGroup } from "./model";
import { uid } from "./tree";

export const POINT_TODO_FLOW_OPEN = "ui.todo.flow.open";

/**
 * 切点 ui.todo.flow.open 的 core: 实现 (#1160): 点子待办依赖流里点一行; 入参: 行 id (群:待办 id), 本账号的待办;
 * 结果: 认出的待办交给 open (打开现有详情, 改优先级, 分区, 截止都在里面) 并返回 true, 认不出返回 false 交回插件的 open 动作。插件可改成打开别的详情。
 */
export function todoFlowOpen(id: string, byUid: Map<string, Todo>, open: (t: Todo) => void): boolean {
  const t = byUid.get(id);
  if (!t) return false;
  open(t);
  return true;
}

/**
 * 点子待办插件页 (#1160, 照 NextTodo 手机 "接下来"): 一屏只留依赖流这一套列表; 宿主补上顶部 "新建" (完整编辑) 与 "看板" (整页看板),
 * 点行打开现有的待办详情。已完成照旧由主人自己在看板里勾掉清除。
 */
export function TodoFlowHost({ board, children }: { board: string; children: ReactNode }) {
  const all = useTodos();
  const [open, add, detail] = useTodoDetail((ch, seq) => nav("chat", ch, String(seq)));
  const byUid = useMemo(() => new Map(all.map((t) => [uid(t), t])), [all]);
  return (
    <FlowOpenCtx.Provider value={(id) => todoFlowOpen(id, byUid, open)}>
      <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-2">
        <div className="flex items-center gap-1">
          <h2 className="mr-auto text-2xl font-bold tracking-tight">接下来</h2>
          {!todos.ro && (
            <Button size="xs" variant="outline" onClick={() => add(homeGroup(all))}>
              <Plus />
              新建
            </Button>
          )}
          <Button asChild size="xs" variant="ghost">
            <a href={board}>
              <Maximize2 />
              看板
            </a>
          </Button>
        </div>
        {children}
      </div>
      {detail}
    </FlowOpenCtx.Provider>
  );
}
