import { THREAD_ESCALATE_LABEL, THREAD_MODE_LABEL, THREAD_STATE_LABEL, type ThreadEscalation, type ThreadList, type ThreadState, type ThreadView } from "./thread";

// 切点 ui.topic.threads (#2425 切点表, 登记 #2507): 议题卡里的 "协作" 分段画什么; 两端同名实现: Web topic/TopicThreads.tsx 调这里, 安卓 TopicThreads.kt 逐字移植
export const POINT_TOPIC_THREADS = "ui.topic.threads";

export type TopicThreadRow = { id: string; title: string; sub: string; state: ThreadState };
// rcpts: 收件人与各自已读 (#2545), claim: "X 接手" 或 "待接手", claimed 标有没有人接; 旧的单收件人记录没有 reads 就都不带
export type TopicThreadEscRow = { id: number; title: string; sub: string; at: number; rcpts?: string; claim?: string; claimed?: boolean };
// summary: 分段标题旁的一句; empty: 没有线程也没有升级时两端不画这一段
export type TopicThreadsView = { summary: string; rows: TopicThreadRow[]; escalations: TopicThreadEscRow[]; empty: boolean };

/** 一条线程一行: 发起方 → 接收方 · 模式 · 状态 · 第 N 轮 (安卓 TopicThreads.title)。 */
export const threadTitle = (t: Pick<ThreadView, "fromName" | "toName" | "mode" | "state" | "round">): string =>
  `${t.fromName} → ${t.toName} · ${THREAD_MODE_LABEL[t.mode]} · ${THREAD_STATE_LABEL[t.state]} · 第 ${t.round} 轮`;

/** 一次升级一行 (安卓 TopicThreads.escTitle / escSub); 时间由各端按自己的格式接在 sub 后面。 */
export const threadEscTitle = (e: Pick<ThreadEscalation, "why" | "shadow">): string => `升级 · ${THREAD_ESCALATE_LABEL[e.why]}${e.shadow ? " (影子期, 只记不拦)" : ""}`;
export const threadEscSub = (e: Pick<ThreadEscalation, "seq" | "hop" | "thread">): string => `#${e.seq} 接力第 ${e.hop} 层${e.thread ? ` · 线程 ${e.thread}` : ""}`;

/** 升级收件人一行 (安卓 TopicThreads.escRcpts): 收件人: A 已读 · B 未读; 没有 reads 给空。 */
export const threadEscRcpts = (e: Pick<ThreadEscalation, "reads">): string => (e.reads?.length ? `收件人: ${e.reads.map((r) => `${r.name} ${r.read ? "已读" : "未读"}`).join(" · ")}` : "");
/** 接手标签 (安卓 TopicThreads.escClaim): 有人接手写 "X 接手", 真升级还没人接写 "待接手", 影子与没有收件人的给空。 */
export const threadEscClaim = (e: Pick<ThreadEscalation, "reads" | "claim" | "shadow">): string => (e.claim ? `${e.claim.name} 接手` : e.reads?.length && !e.shadow ? "待接手" : "");

function escRow(e: ThreadEscalation): TopicThreadEscRow {
  const rcpts = threadEscRcpts(e);
  const claim = threadEscClaim(e);
  return { id: e.id, title: threadEscTitle(e), sub: threadEscSub(e), at: e.at, ...(rcpts ? { rcpts } : {}), ...(claim ? { claim, claimed: !!e.claim } : {}) };
}

/** 切点 ui.topic.threads 的 core: 一个议题的线程列表 → 分段摘要, 线程行与升级行 (安卓 TopicThreads.summary 同口径)。 */
export function topicThreadsView(list: ThreadList): TopicThreadsView {
  const esc = list.escalations.length ? ` · ${list.escalations.length} 次升级` : "";
  return {
    summary: `${list.threads.length} 条线程${esc}`,
    rows: list.threads.map((t) => ({ id: t.id, title: threadTitle(t), sub: t.packet.goal, state: t.state })),
    escalations: list.escalations.map(escRow),
    empty: !list.threads.length && !list.escalations.length,
  };
}
