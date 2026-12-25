import type { TodoItemRef } from "@hx-aioa/protocol";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { newTodoId, todos, type Todo, type TodoStore } from "../../core/todos";
import { TodoItemSheet } from "./TodoItemSheet";
import { uid } from "./tree";

// store: 自己的待办, 或别人共享给我的那份 (#204)
export const useTodos = (store: TodoStore = todos) => {
  useSyncExternalStore((fn) => store.changed.on(fn), () => store.version);
  return store.all();
};

/** 只有 on 时才拉待办, 否则给空表; 待办按账号独享 (#200), 每个账号拉到的是自己的。 */
export function useTodosIf(on: boolean) {
  useSyncExternalStore((fn) => todos.changed.on(fn), () => todos.version);
  return on ? todos.all() : [];
}

/**
 * 待办详情与编辑的弹层 (#1310, 内容是待办插件的插件界面): 返回 [打开详情, 新建, 要渲染的元素];
 * 详情的数据由插件随 pdata_sync 重取, 这条在本地没了 (删了) 就关掉。
 */
export function useTodoDetail(): [(t: Todo) => void, (channel: string, parent?: string, area?: string) => void, React.ReactNode, (r: TodoItemRef) => void] {
  const all = useTodos();
  const [at, setAt] = useState<TodoItemRef | null>(null);
  const byUid = useMemo(() => new Map(all.map((t) => [uid(t), t])), [all]);
  const open = (t: Todo) => setAt({ channel: t.channel, id: t.id, ...(t.owner ? { owner: t.owner } : {}) });
  const add = (channel: string, parent?: string, area?: string) => setAt({ channel, id: newTodoId(), fresh: true, ...(parent ? { parent } : {}), ...(area ? { area } : {}) });
  const gone = !!at && !at.fresh && !at.owner && todos.loaded && !byUid.has(uid(at));
  useEffect(() => {
    if (gone) setAt(null);
  }, [gone]);
  const node = at && !gone ? <TodoItemSheet at={at} byUid={byUid} onOpen={open} onClose={() => setAt(null)} /> : null;
  return [open, add, node, setAt];
}
