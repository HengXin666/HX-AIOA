import { BOARD_GROUP, MAX_TODO_NOTE, type Topic, type TodoInput, type TodoItem, type TodoState } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { aop } from "../aop/run";
import type { GrantAdvices, GrantPoints } from "../ctx/grant-points";
import { syncTodos } from "./api-todos";
import type { TodoLinked } from "./todos";
import type { TodoSvc } from "./todo-svc";
import { boardWritten } from "../converge/write";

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

/** 过切点 todo.topic.follow, 按群一批 upsert, 每群推一次同步; pick 只让这些行参与 (存量对账用); 返回改了的行。 */
export async function followTopicRows(core: Core, svc: TodoSvc, topic: TodoTopicRef, cause: TodoTopicCause, by: string, now = Date.now(), pick?: (t: TodoItem) => boolean): Promise<TodoItem[]> {
  const uid = core.users.ownerId();
  if (!uid) return [];
  const items = pick ? svc.todos.all(uid).filter((x) => pick(x.item)) : svc.todos.all(uid);
  if (!items.length) return [];
  const out = await aop.run(core, "todo.topic.follow", { uid, topic, cause, by, items, now }, topicFollowCore);
  const byGrp = new Map<string, TodoInput[]>();
  for (const w of out.inputs) byGrp.set(w.grp, [...(byGrp.get(w.grp) ?? []), w.input]);
  const rows: TodoItem[] = [];
  for (const [grp, inputs] of byGrp) {
    const w = svc.todos.upsert(grp, inputs, now, uid);
    if (typeof w === "string") {
      console.warn("待办跟着议题没写进去:", w);
      continue;
    }
    if (w.rev) syncTodos(core, grp, w.rev, uid);
    if (grp === BOARD_GROUP) boardWritten(core, by, items.flatMap((x) => (x.grp === grp ? [x.item] : [])), w.todos);
    rows.push(...w.todos);
  }
  return rows;
}

/** 同上, 返回改了的标题 (结单回执与点头用)。 */
export const followTopic = async (core: Core, svc: TodoSvc, topic: TodoTopicRef, cause: TodoTopicCause, by: string, now = Date.now()): Promise<string[]> =>
  (await followTopicRows(core, svc, topic, cause, by, now)).map((t) => t.title);

const TOPIC_IN_TITLE = /议题#(\d+)(?!\d)/g;
/** 一行关联的议题: 写了 topic 就是它, 没写认标题里的每个 议题#N (同 linksTopic)。 */
const topicsOf = (t: TodoItem): number[] => (t.topic !== undefined ? [t.topic] : [...t.title.matchAll(TOPIC_IN_TITLE)].map((m) => Number(m[1])));
const approvedAt = (t: TodoItem): number | undefined => (t.review?.st === "approved" ? t.review.log.reduce<number | undefined>((m, l) => (l.call === "approve" ? Math.max(m ?? 0, l.at) : m), undefined) : undefined);

/**
 * 存量对账 (#30355): 切点上线前就结掉的议题与点过的头不会再触发, 这里按现状补跟, 幂等。
 * 议题已结单 / 已放弃而关联待办还没完成的, 走同一条 todo.topic.follow 改已完成 / 放弃;
 * 评审件已点头的议题还开着, 同议题待进行与挂起且点头之后没人再改过的改进行中 (之后被改回挂起的是有意的, 不再拉回)。
 * 返回改了的行。
 */
export async function topicReconcile(core: Core, svc: TodoSvc, now = Date.now()): Promise<TodoItem[]> {
  const uid = core.users.ownerId();
  if (!uid) return [];
  const all = svc.todos.all(uid).map((x) => x.item);
  const live = all.filter((t) => !FINAL.includes(t.state) && !t.every && !t.review);
  const ids = new Set(live.flatMap(topicsOf));
  const nods = new Map<number, number>();
  for (const t of all) {
    const at = approvedAt(t);
    if (at !== undefined && t.topic !== undefined) nods.set(t.topic, Math.max(nods.get(t.topic) ?? 0, at));
  }
  const out: TodoItem[] = [];
  for (const id of ids) {
    const tp = core.chats.topics.get(id);
    if (!tp) continue;
    const ref = { id: tp.id, room: tp.room, title: tp.title };
    if (tp.status === "done" || tp.status === "dropped") out.push(...(await followTopicRows(core, svc, ref, tp.status, uid, now)));
    else if (nods.has(id)) out.push(...(await followTopicRows(core, svc, ref, "approved", uid, now, (t) => (t.updated ?? 0) < nods.get(id)!)));
  }
  return out;
}

// 读时对账最多 5 分钟一次 (同 GitHub 待办同步的节奏): 每次都扫主人全部待办在读看板频繁时太费行读取; cron 不受限
const READ_GAP = 5 * 60_000;
let lastRead = 0;
/** 读看板与读本群待办前调: 距上次超过 5 分钟才跑一次存量对账。 */
export async function topicReconcileOnRead(core: Core, svc: TodoSvc, now = Date.now()): Promise<TodoItem[]> {
  if (now - lastRead < READ_GAP) return [];
  lastRead = now;
  return topicReconcile(core, svc, now);
}
/** 单测用: 清掉读时节流。 */
export const resetReadGap = () => void (lastRead = 0);

/** 待办插件挂在内核切点 topic.settled 上: 结单之后关联的待办与看板行跟着改, 改了的标题并进 todos。 */
export const TODO_TOPIC_ASPECTS: GrantAdvices<TodoSvc> = {
  "topic.settled": async (svc, jp, next, ctx) => {
    const out = await next();
    const x = jp.input;
    const titles = await followTopic(ctx.core(), svc, { id: x.topic.id, room: x.topic.room, title: x.topic.title }, x.status, x.by, x.now).catch((e: unknown) => (console.warn("待办跟着议题结单失败:", e), [] as string[]));
    return { ...out, todos: [...out.todos, ...titles] };
  },
};
