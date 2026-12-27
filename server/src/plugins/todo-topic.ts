import { MAX_TODO_NOTE, type Topic, type TodoInput, type TodoState } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { aop } from "../aop/run";
import type { GrantAdvices, GrantPoints } from "../ctx/grant-points";
import { syncTodos } from "./api-todos";
import type { TodoLinked } from "./todos";
import type { TodoSvc } from "./todo-svc";

// 待办跟着议题 (#2149): 议题结单 (内核切点 topic.settled) 与评审件点头后, 颁发人账号里关联这个议题的待办与看板行一起改状态
export type TodoTopicCause = "approved" | "done" | "dropped";
export type TodoTopicRef = Pick<Topic, "id" | "room" | "title">;
export type TodoTopicWrite = { grp: string; input: TodoInput };
type In<P extends keyof GrantPoints> = GrantPoints[P]["in"];
type Out<P extends keyof GrantPoints> = GrantPoints[P]["out"];

const FINAL: readonly TodoState[] = ["done", "dropped"];
const WAITING: readonly TodoState[] = ["open", "hold"];
const HEAD: Record<TodoTopicCause, string> = { approved: "主人已点头", done: "议题已结单", dropped: "议题已放弃" };
const hhmm = (ms: number) => new Date(ms + 8 * 3_600_000).toISOString().slice(5, 16).replace("T", " ");

/** 关联这个议题: topic 字段等于议题 id; 没写 topic 的存量行认标题里的 议题#N (N 后面不再跟数字)。 */
export function linksTopic(t: TodoLinked["item"], id: number): boolean {
  if (t.topic !== undefined) return t.topic === id;
  return new RegExp(`议题#${id}(?!\\d)`).test(t.title);
}

const nextOf = (cause: TodoTopicCause, s: TodoState): TodoState | null => {
  if (cause === "approved") return WAITING.includes(s) ? "doing" : null;
  return FINAL.includes(s) ? null : cause;
};

/** todo.topic.follow 的 core:topic-follow: 挑关联行, 结单改完成或放弃, 点头把待进行与挂起改进行中, 说明前面加一行原因; 周期待办与评审件行不动。 */
export const topicFollowCore = async (x: In<"todo.topic.follow">): Promise<Out<"todo.topic.follow">> => ({
  inputs: x.items.flatMap(({ grp, item: t }) => {
    if (t.every || t.review || !linksTopic(t, x.topic.id)) return [];
    const state = nextOf(x.cause, t.state);
    if (!state) return [];
    const line = `[${hhmm(x.now)}] ${HEAD[x.cause]} (议题#${x.topic.id}), 待办跟着改${state === "doing" ? "进行中" : state === "done" ? "已完成" : "放弃"}`;
    return [{ grp, input: { id: t.id, state, note: [line, t.note ?? ""].filter(Boolean).join("\n").slice(0, MAX_TODO_NOTE) } }];
  }),
});

/** 过切点 todo.topic.follow, 按群一批 upsert, 每群推一次同步; 返回改了的标题。 */
export async function followTopic(core: Core, svc: TodoSvc, topic: TodoTopicRef, cause: TodoTopicCause, by: string, now = Date.now()): Promise<string[]> {
  const uid = core.users.ownerId();
  if (!uid) return [];
  const items = svc.todos.all(uid);
  const out = await aop.run(core, "todo.topic.follow", { uid, topic, cause, by, items, now }, topicFollowCore);
  const byGrp = new Map<string, TodoInput[]>();
  for (const w of out.inputs) byGrp.set(w.grp, [...(byGrp.get(w.grp) ?? []), w.input]);
  const titles: string[] = [];
  for (const [grp, inputs] of byGrp) {
    const w = svc.todos.upsert(grp, inputs, now, uid);
    if (typeof w === "string") {
      console.warn("待办跟着议题没写进去:", w);
      continue;
    }
    if (w.rev) syncTodos(core, grp, w.rev, uid);
    titles.push(...w.todos.map((t) => t.title));
  }
  return titles;
}

/** 待办插件挂在内核切点 topic.settled 上: 结单之后关联的待办与看板行跟着改, 改了的标题并进 todos。 */
export const TODO_TOPIC_ASPECTS: GrantAdvices<TodoSvc> = {
  "topic.settled": async (svc, jp, next, ctx) => {
    const out = await next();
    const x = jp.input;
    const titles = await followTopic(ctx.core(), svc, { id: x.topic.id, room: x.topic.room, title: x.topic.title }, x.status, x.by, x.now).catch((e: unknown) => (console.warn("待办跟着议题结单失败:", e), [] as string[]));
    return { ...out, todos: [...out.todos, ...titles] };
  },
};
