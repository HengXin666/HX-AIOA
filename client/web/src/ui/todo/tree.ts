import type { Todo } from "../../core/todos";

// 待办的两个小工具: 是否结束, 跨群唯一键 (看板与详情的宿主用; 父子树与看法在协议 todo-board-model.ts)
export const finished = (t: Todo) => t.state === "done" || t.state === "dropped";
// 看全部群时不同群的待办 id 可能相同, 一律带群区分
export const uid = (t: Pick<Todo, "channel" | "id">) => `${t.channel}:${t.id}`;
