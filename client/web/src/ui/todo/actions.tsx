import { useState, useSyncExternalStore } from "react";
import { kitToast } from "../kit/feedback";
import { newTodoId, storeOf, todos, type Todo, type TodoDraft, type TodoStore } from "../../core/todos";
import { areasOf, dueText } from "./model";
import { TodoEdit } from "./TodoEdit";
import { TodoSheet } from "./TodoSheet";
import { finished } from "./tree";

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

/** 主人清除看板上已完成的活 (#1062): 删掉这行, 两端随 pdata_sync 一起消失。 */
export async function clearDone(t: Todo): Promise<void> {
  await storeOf(t).remove(t);
  kitToast(`已清除: ${t.title}`);
}

type Detail = { kind: "sheet"; channel: string; id: string } | { kind: "edit"; d: TodoDraft; fresh: boolean } | null;

/** 待办详情与编辑的弹层: 返回 [打开详情, 新建, 要渲染的元素]; 详情里的数据跟着同步刷新。 */
export function useTodoDetail(onJump?: (channel: string, seq: number) => void, store: TodoStore = todos): [(t: Todo) => void, (channel: string, parent?: string, area?: string) => void, React.ReactNode] {
  const all = useTodos(store);
  const [st, setSt] = useState<Detail>(null);
  const close = () => setSt(null);
  const open = (t: Todo) => setSt({ kind: "sheet", channel: t.channel, id: t.id });
  const owner = store.owner ? { owner: store.owner } : {};
  const add = (channel: string, parent?: string, area?: string) => setSt({ kind: "edit", fresh: true, d: { id: newTodoId(), channel, title: "", state: "open", prio: 2, ...owner, ...(parent ? { parent } : {}), ...(area ? { area } : {}) } });
  let node: React.ReactNode = null;
  if (st?.kind === "sheet") {
    const t = all.find((x) => x.channel === st.channel && x.id === st.id);
    if (t)
      node = (
        <TodoSheet
          t={t}
          all={all}
          onClose={close}
          onEdit={() => setSt({ kind: "edit", fresh: false, d: store.draftOf(t) })}
          onAddSub={() => add(t.channel, t.id, t.owner ? t.area : undefined)}
          onOpen={open}
          onJump={onJump}
        />
      );
  } else if (st?.kind === "edit") {
    node = <TodoEdit draft={st.d} fresh={st.fresh} areas={areasOf(all)} onClose={close} />;
  }
  return [open, add, node];
}
