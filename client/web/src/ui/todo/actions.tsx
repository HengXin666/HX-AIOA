import type { TodoItemRef } from "@hx-aioa/protocol";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { kitToast } from "../kit/feedback";
import { newTodoId, storeOf, todos, type Todo, type TodoStore } from "../../core/todos";
import { dueText } from "./model";
import { TodoItemSheet } from "./TodoItemSheet";
import { finished, uid } from "./tree";

// 撤销条停留多久
const UNDO_MS = 6000;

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
 * 勾选完成 / 取消 (对照安卓 TodoUndo): 完成后出撤销条; 周期待办由服务端排到下一期, 提示新的截止, 撤销时退回上一期。
 */
export async function tick(t: Todo, done: boolean): Promise<void> {
  const prev = t.state;
  const todos = storeOf(t);
  await todos.setState(t, done ? "done" : prev === "done" || prev === "dropped" ? "open" : prev);
  if (!done) return;
  const now = todos.find(t.channel, t.id);
  const rolled = Boolean(now && now.prevDue !== undefined && (now.runs ?? 0) > (t.runs ?? 0) && !finished(now));
  kitToast(rolled && now?.due ? `已排到下一期 ${dueText(now.due)}` : `已完成: ${t.title}`, {
    duration: UNDO_MS,
    action: { label: "撤销", onClick: () => void (rolled && now ? todos.undoRoll(now) : todos.setState(now ?? t, prev)) },
  });
}

/**
 * 待办详情与编辑的弹层 (#1310, 内容是待办插件的插件界面): 返回 [打开详情, 新建, 要渲染的元素];
 * 详情的数据由插件随 pdata_sync 重取, 这条在本地没了 (删了) 就关掉。
 */
export function useTodoDetail(): [(t: Todo) => void, (channel: string, parent?: string, area?: string) => void, React.ReactNode] {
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
  return [open, add, node];
}
