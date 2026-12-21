import { parseProgressCard, topicAgents, topicWorkersOf, type TopicCardMsg, type TopicNode } from "@hx-aioa/protocol";
import { useEffect, useSyncExternalStore } from "react";
import { usePresence } from "../../app/hooks";
import { chats, type Message } from "../../core/chats";
import { Emitter } from "../../core/emitter";

// 侧栏群行展开的议题树 (#861, 切点 ui.chat.topic.agents) 的数据: 每个群见过的派活进度卡 (群的最新一条与本机缓存的会话页), 按消息 id 留最新一版
const OPEN_KEY = "aioa.nav.topics.open";

const cardOf = (m: Message | undefined): TopicCardMsg | null => {
  const raw = m?.kind === "event" ? (m.data as { progress?: unknown }).progress : undefined;
  const card = raw ? parseProgressCard(raw) : null;
  return card && m ? { id: m.id, seq: m.seq, source: m.source.id, card } : null;
};

class TopicStore {
  readonly changed = new Emitter<void>();
  private seen = new Map<string, Map<string, TopicCardMsg>>();
  private users = 0;
  private off: (() => void) | null = null;
  private tick = 0;

  version = (): number => this.tick;

  use(): () => void {
    this.users++;
    if (!this.off) this.off = chats.changed.on(() => this.follow());
    this.follow();
    return () => {
      this.users--;
      if (this.users > 0 || !this.off) return;
      this.off();
      this.off = null;
    };
  }

  /** 收进一条; 同一张卡留 seq 最大的; 返回有没有变。 */
  private take(channel: string, m: Message | undefined): boolean {
    const c = cardOf(m);
    if (!c) return false;
    const box = this.seen.get(channel) ?? new Map<string, TopicCardMsg>();
    if ((box.get(c.id)?.seq ?? -1) >= c.seq) return false;
    box.set(c.id, c);
    this.seen.set(channel, box);
    return true;
  }

  private follow(): void {
    let moved = false;
    for (const [ch, m] of Object.entries(chats.snapshot().last)) moved = this.take(ch, m) || moved;
    if (!moved) return;
    this.tick++;
    this.changed.emit();
  }

  /** 本群见过的卡: 收进来的加上会话页缓存里的。 */
  cards(channel: string): TopicCardMsg[] {
    for (const m of chats.thread(channel)?.items ?? []) this.take(channel, m);
    return [...(this.seen.get(channel)?.values() ?? [])];
  }
}

export const topicStore = new TopicStore();

/** 一个群的议题树: 在跑的进度卡按议题分组, 加上 presence 里工作中的桥接 Agent (协议 topicAgents)。 */
export function useTopicNodes(channel: string): TopicNode[] {
  useEffect(() => topicStore.use(), []);
  useSyncExternalStore((fn) => topicStore.changed.on(fn), topicStore.version);
  const pres = usePresence(channel);
  const now = Date.now();
  return topicAgents(topicStore.cards(channel), topicWorkersOf(pres.typing, now), now);
}

/** 展开了哪些群的议题树, 记在本机 (同侧栏其它折叠状态)。 */
export function readOpenTopics(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(OPEN_KEY) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

export function flipOpenTopic(open: ReadonlySet<string>, channel: string): Set<string> {
  const next = new Set(open);
  if (!next.delete(channel)) next.add(channel);
  localStorage.setItem(OPEN_KEY, JSON.stringify([...next]));
  return next;
}
