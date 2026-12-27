import { ctxScopeTopic, ctxSourceId, ctxTopicFollowCore, ctxTopicReachCore, type CtxGrant, type Envelope } from "@hx-aioa/protocol";
import { hopOf, senderUid } from "../bots";
import { groupOf } from "../store";
import type { Core } from "../core";
import { aop } from "../aop/run";
import { agentIdle, moveBridge } from "./pool";

// 议题范围 (#844): 读者能读的议题 (各带开议题时收进来的 seq) 与能不能读群流
export type TopicReach = { topics: Map<number, Set<number>>; stream: boolean };

function reachOf(core: Core, room: string, ids: readonly number[], stream: boolean): TopicReach {
  const topics = new Map<number, Set<number>>();
  for (const id of ids) {
    const t = core.chats.topics.get(id);
    if (t && t.room === room) topics.set(id, new Set(t.collected));
  }
  return { topics, stream };
}

/** 没经切点算的读者 (同步路径) 按最严: 只它的议题, 不读群流; 不是议题范围的为 null。 */
export function topicReachStrict(core: Core, g: CtxGrant): TopicReach | null {
  const id = ctxScopeTopic(g.scope);
  return id === undefined || g.scope.kind !== "room" ? null : reachOf(core, g.scope.channel, [id], false);
}

/** 切点 agent.topic.reach: 议题范围的令牌按切点结果收窄; 议题已删时什么都读不到。 */
export async function topicReach(core: Core, g: CtxGrant): Promise<TopicReach | null> {
  const id = ctxScopeTopic(g.scope);
  if (id === undefined || g.scope.kind !== "room") return null;
  const topic = core.chats.topics.get(id);
  if (!topic || topic.room !== g.scope.channel) return { topics: new Map(), stream: false };
  const out = await aop.run(core, "agent.topic.reach", { grant: g, topic }, async (x) => ctxTopicReachCore(x.topic.id));
  return reachOf(core, g.scope.channel, out.topics, out.stream);
}

/** 这条消息在读得到的范围里吗: 议题里的看议题; 议题卡与结论卡看它的议题; 收进议题的群消息算议题的; 其余是群流。 */
export function reachHas(r: TopicReach, ev: Envelope): boolean {
  if (ev.topic) return r.topics.has(ev.topic);
  const card = ev.kind === "event" ? ev.data.topic?.id : undefined;
  if (card !== undefined && r.topics.has(card)) return true;
  for (const got of r.topics.values()) if (got.has(ev.seq)) return true;
  return r.stream;
}

/** 议题范围的令牌发言没写议题时进的议题: 它的议题 (还在读得到的范围里时)。 */
export function homeTopic(r: TopicReach | null, g: CtxGrant): number | undefined {
  const id = ctxScopeTopic(g.scope);
  return r && id !== undefined && r.topics.has(id) ? id : undefined;
}

/**
 * 切点 agent.topic.follow (#2075): 调度复用 (#1251) 把空闲的桥接 Agent 改去了别的议题, 人在它干过活的议题里 @ 它时,
 * 它在那里发过言又哪儿都没在跑就跟回来 (范围改到这个议题), 触发与投递状态再按新范围判; 别的情况原样返回。
 */
export async function followTopic(core: Core, g: CtxGrant, ev: Envelope): Promise<CtxGrant> {
  const at = ev.topic, home = ctxScopeTopic(g.scope), room = groupOf(ev);
  if (!g.target || !g.joined || at === undefined || home === undefined || at === home || hopOf(ev) || g.scope.kind !== "room" || room !== g.scope.channel) return g;
  const topic = core.chats.topics.get(at);
  if (!topic || topic.room !== room || topic.status !== "open") return g;
  try {
    const spoke = core.chats.topics.stats([at]).some((r) => r.row.who === ctxSourceId(g.id));
    const out = await aop.run(core, "agent.topic.follow", { grant: g, topic, by: senderUid(core, ev) ?? "", spoke, idle: agentIdle(core, g) }, async (x) => ctxTopicFollowCore(x));
    return out.follow ? moveBridge(core, g, room, at) : g;
  } catch (e) {
    console.warn("议题跟回判定出错, 照原范围:", e);
    return g;
  }
}
