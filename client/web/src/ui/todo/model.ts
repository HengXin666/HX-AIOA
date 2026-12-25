import { DEFAULT_TODO_GROUP, type Todo } from "../../core/todos";

// 看板宿主的 "新建" 放哪个群 (对照安卓 todo/TodoModel.kt); 列表, 重点卡, 消息下挂的待办, 看板, 详情都是待办插件的插件界面

/** 在 "全部" 里新建时放哪个群: 待办插件的群优先, 否则待办最多的群。 */
export function homeGroup(rows: Todo[]): string {
  if (rows.some((t) => t.channel === DEFAULT_TODO_GROUP)) return DEFAULT_TODO_GROUP;
  const count = new Map<string, number>();
  for (const t of rows) count.set(t.channel, (count.get(t.channel) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? DEFAULT_TODO_GROUP;
}
