import type { TodoItem } from "@hx-aioa/protocol";

const TOPIC_IN_TITLE = /议题#(\d+)(?!\d)/;

/** 看板行落到哪个议题 (#2426 迁移风险第 2 条): 先认 topic 字段, 没写的认标题里的 议题#N (同待办跟议题 linksTopic 的口径); 议题不在返回 null。 */
export function linksTopicId(t: Pick<TodoItem, "topic" | "title">, exists: (id: number) => boolean): number | null {
  const id = t.topic ?? Number(t.title.match(TOPIC_IN_TITLE)?.[1] ?? 0);
  return id > 0 && exists(id) ? id : null;
}
