import type { Envelope } from "./event";

// 协作线程在议题消息流里折叠 (#2595, 切点 ui.topic.thread.fold): 线程的每一步 (data.thread) 与云 Agent 接着线程 @ 回的回合卡 (data.threadReply)
// 只留在线程里; 议题流里每条线程最多一行 "t7 新回复 · 打开线程", 画在它最新一条的位置, 点开是线程弹层。升级 (escalate) 是给人看的, 照常单画。
// Web TopicView 与安卓 TopicPages 都按这里算 (安卓 proto ThreadFold.kt 同名移植, 同一份样例)
export const POINT_THREAD_FOLD = "ui.topic.thread.fold";
export const THREAD_FOLD_OPEN = "打开线程";

/** 折叠行的字: "t7 新回复 · 打开线程", 多于一条写条数。 */
export const threadFoldText = (id: string, n: number): string => `${id} ${n > 1 ? `${n} 条` : ""}新回复 · ${THREAD_FOLD_OPEN}`;

type Foldable = Pick<Envelope, "seq" | "kind"> & { data?: unknown; deleted?: unknown };

/** 这条消息属于哪条线程 (要收起的): 线程步骤 (升级除外) 或接着线程回的回合卡; 不是的给 undefined。 */
export function threadOfMsg(m: Foldable): string | undefined {
  if (m.kind !== "event" || m.deleted) return undefined;
  const d = m.data as { thread?: { id?: unknown; kind?: unknown }; threadReply?: { id?: unknown } } | undefined;
  if (d?.thread && typeof d.thread.id === "string" && d.thread.kind !== "escalate") return d.thread.id;
  if (d?.threadReply && typeof d.threadReply.id === "string") return d.threadReply.id;
  return undefined;
}

export type ThreadFoldRow<T> = { msg: T } | { fold: { thread: string; n: number; seq: number; text: string } };

/** 按顺序把线程消息收成每线程一行, 画在它最新一条的位置; 其余原样。 */
export function threadFold<T extends Foldable>(items: readonly T[]): ThreadFoldRow<T>[] {
  const last = new Map<string, number>();
  const count = new Map<string, number>();
  items.forEach((m, i) => {
    const t = threadOfMsg(m);
    if (!t) return;
    last.set(t, i);
    count.set(t, (count.get(t) ?? 0) + 1);
  });
  const out: ThreadFoldRow<T>[] = [];
  items.forEach((m, i) => {
    const t = threadOfMsg(m);
    if (!t) out.push({ msg: m });
    else if (last.get(t) === i) out.push({ fold: { thread: t, n: count.get(t)!, seq: m.seq, text: threadFoldText(t, count.get(t)!) } });
  });
  return out;
}

/** 线程弹层里 "群里的回复": 接着这条线程回的回合卡 (客户端已有的消息里挑, 不多读)。 */
export const threadReplies = <T extends Foldable>(items: readonly T[], thread: string): T[] =>
  items.filter((m) => m.kind === "event" && !m.deleted && (m.data as { threadReply?: { id?: unknown } } | undefined)?.threadReply?.id === thread);
