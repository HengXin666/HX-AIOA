import type { BoardItem, CtxGrant, TaskDoneGuardIn, TaskDoneGuardOut, TaskVerifyIn, TodoDoneCheck, LedgerLinked, LedgerSource, ReviewCall, ReviewLevel, ReviewQuote, TodoInput, TodoItem, TodoReview } from "@hx-aioa/protocol";
import type { TodoTopicCause, TodoTopicRef, TodoTopicWrite } from "./todo-topic";
import type { TodoLinked } from "./todos";

// 待办插件的切点入参与结果 (契约登记在协议 AOP_POINTS): 任务看板 (#1062, core: 在 server/src/ctx/board.ts) 与评审件 (#2025, core: 在 server/src/plugins/todo-review.ts)
export type TodoPoints = {
  "todo.board.read": { in: { grant: CtxGrant; items: BoardItem[] }; out: { items: BoardItem[] } };
  "todo.board.write": { in: { grant: CtxGrant; inputs: TodoInput[] }; out: { inputs: TodoInput[]; deny?: string } };
  "todo.done.check": { in: TodoDoneCheck; out: { deny?: string } };
  "task.done.guard": { in: TaskDoneGuardIn; out: TaskDoneGuardOut };
  "task.verify.settle": { in: TaskVerifyIn; out: { done: string[] } };
  "todo.board.follow": { in: { grant: CtxGrant; state: "done" | "error"; reason: string; items: TodoItem[]; now: number }; out: { inputs: TodoInput[] } };
  "todo.topic.follow": { in: { uid: string; topic: TodoTopicRef; cause: TodoTopicCause; by: string; items: TodoLinked[]; now: number }; out: { inputs: TodoTopicWrite[] } };
  "todo.ledger.rows": { in: { uid: string; sources: LedgerSource[] }; out: { items: LedgerLinked[] } };
  "review.register.match": { in: { room: string; seq: number; uid: string; main: boolean; text: string; mentions: string[] }; out: { hit: boolean; kw?: string; lv?: ReviewLevel; owner?: string; issue?: number } };
  "review.gate.check": { in: { uid: string; title: string; review: TodoReview }; out: { missing: string[] } };
  "review.transition": { in: { uid: string; by: string; main: boolean; now: number; call: Exclude<ReviewCall, "register">; review: TodoReview; missing: string[]; why?: string; diff?: string; quote?: ReviewQuote }; out: { review?: TodoReview; deny?: string } };
};
