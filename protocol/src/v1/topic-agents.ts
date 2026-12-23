import { PROGRESS_STATE_LABEL, progressStepLine, type ProgressCard, type ProgressState } from "./progress-card";
import { CTX_MENTION_PREFIX, ctxWorkOf, type CtxWork } from "./ctx";
import type { ViewTone } from "./plugin-view";

// 切点 ui.chat.topic.agents (#861): 侧栏群行展开的树, 群里进行中的议题 (派活进度卡) 与每个议题里正在运行的 Agent;
// 桥接 Agent 在回群里的 @ (agent.mention.work 算出工作中) 又没有进行中的卡时, 单列在 "回复群里的 @" 下; 两端照它画 (安卓 proto/TopicAgents.kt)

// 在跑的卡: 在做与需要你看; 待开工的还没人动, 已完成的不算
export const TOPIC_RUNNING: readonly ProgressState[] = ["working", "blocked"];
// 卡片这么久没换内容就当 Agent 已经不在跑 (进度卡最多每 30 秒写一次, 在跑的 Agent 早就换过了)
export const TOPIC_STALE_MS = 2 * 60 * 60_000;
export const TOPIC_CHAT_KEY = "chat";
export const TOPIC_CHAT_TITLE = "回复群里的 @";
export const TOPIC_WORKING_LINE = "正在回复";

// 群里一条进度卡消息: 消息 id (换内容时不变), seq (越大越新), 发送者 (外接 Agent 的来源 id, 与 @ 目标同形)
export type TopicCardMsg = { id: string; seq: number; source: string; card: ProgressCard };
// presence 里工作中的桥接 Agent
export type TopicWorker = { id: string; name: string };
// seq: 进度卡那条消息 (议题取最新一张, Agent 取它这张), 点了进群定位到它; 回复群里的 @ 那组没有卡, 不给
export type TopicAgent = { id: string; name: string; line: string; tone: ViewTone; seq?: number };
export type TopicNode = { key: string; issue?: number; title: string; url?: string; agents: TopicAgent[]; seq?: number };

/** presence 的 typing 里哪些是工作中的外接 Agent (真人在输入不算, 过期的不算, 出错与超时的不算)。 */
export function topicWorkersOf(typing: readonly { id: string; name: string; until?: number; work?: CtxWork }[], now: number): TopicWorker[] {
  return typing.filter((p) => p.id.startsWith(CTX_MENTION_PREFIX) && (p.until === undefined || p.until > now) && ctxWorkOf(p, now).state === "working").map((p) => ({ id: p.id, name: p.name }));
}

const lineOf = (c: ProgressCard): string => {
  if (c.state === "blocked") return [PROGRESS_STATE_LABEL.blocked, c.blocker].filter(Boolean).join(" · ");
  return progressStepLine(c.step) || c.act?.text || PROGRESS_STATE_LABEL[c.state];
};

/** 切点 ui.chat.topic.agents 的 core: 每张卡取最新一版 (议题与 Agent 带卡那条的 seq, 点了定位), 留在跑且不太旧的, 按议题 (issue 号) 分组, 新动静的议题在前; 工作中的桥接 Agent 没在任何议题里的单列一组, 放最后。 */
export function topicAgents(msgs: readonly TopicCardMsg[], working: readonly TopicWorker[], now: number): TopicNode[] {
  const latest = new Map<string, TopicCardMsg>();
  for (const m of msgs) if ((latest.get(m.id)?.seq ?? -1) < m.seq) latest.set(m.id, m);
  const topics = new Map<number, TopicNode & { at: number }>();
  const seen = new Set<string>();
  for (const m of [...latest.values()].sort((a, b) => b.seq - a.seq)) {
    const c = m.card;
    if (!TOPIC_RUNNING.includes(c.state) || (c.at > 0 && now - c.at > TOPIC_STALE_MS) || seen.has(`${c.issue}|${m.source}`)) continue;
    seen.add(`${c.issue}|${m.source}`);
    const t = topics.get(c.issue) ?? { key: `#${c.issue}`, issue: c.issue, title: c.title ? `#${c.issue} ${c.title}` : `#${c.issue}`, ...(c.url ? { url: c.url } : {}), agents: [], seq: m.seq, at: 0 };
    t.agents.push({ id: m.source, name: c.agent, line: lineOf(c), tone: c.state === "blocked" ? "warning" : "primary", seq: m.seq });
    t.at = Math.max(t.at, c.at);
    topics.set(c.issue, t);
  }
  const out: TopicNode[] = [...topics.values()].sort((a, b) => b.at - a.at).map(({ at: _at, ...t }) => t);
  const inTopic = new Set(out.flatMap((t) => t.agents.map((a) => a.id)));
  const chat = working.filter((w) => !inTopic.has(w.id)).map((w) => ({ id: w.id, name: w.name, line: TOPIC_WORKING_LINE, tone: "primary" as const }));
  if (chat.length) out.push({ key: TOPIC_CHAT_KEY, title: TOPIC_CHAT_TITLE, agents: chat });
  return out;
}

/** 群行收起时标的数: 树里有几个不同的 Agent 在跑。 */
export function topicAgentCount(nodes: readonly TopicNode[]): number {
  return new Set(nodes.flatMap((t) => t.agents.map((a) => a.id))).size;
}
