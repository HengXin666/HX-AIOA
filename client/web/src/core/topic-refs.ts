import { PATH_TOPIC_REFS, TOPIC_REFS_Q, type Envelope, type Topic, type TopicRef, type TopicRefs } from "@hx-aioa/protocol";
import { useEffect, useSyncExternalStore } from "react";
import { api } from "./auth";
import { Emitter } from "./emitter";
import { link } from "./link";
import { topicKind, topicOf } from "./topic-model";
import { topics } from "./topics";

// 消息正文里 议题#号 的胶囊数据 (#1782): 本地已有的议题 (列表, 打开过的) 直接用; 没有的号在画出来时攒一批查一次 (GET topic-refs) 并记住,
// 查不到 (不存在或看不到的群) 记 null, 原样显示文字; 状态随议题卡的 ev 帧变, 不轮询
const BATCH_MS = 40;
const refOf = (t: Topic): TopicRef => ({ id: t.id, room: t.room, title: t.title, status: t.status, ...(t.tag ? { tag: t.tag } : {}) });

class TopicRefStore {
  readonly changed = new Emitter<void>();
  private known = new Map<number, TopicRef | null>();
  private queued = new Set<number>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  version = 0;

  attach(): () => void {
    const offEv = link.frames.on((f) => {
      if (f.t !== "ev") return;
      const ev = f.ev as Envelope;
      const t = ev.kind !== "metric" && topicKind(ev) ? topicOf(ev) : undefined;
      if (t) this.put(refOf(t));
    });
    const offTopics = topics.changed.on(() => this.bump());
    return () => (offEv(), offTopics());
  }

  /** undefined: 还不知道 (先原样文字); null: 不存在或看不到。 */
  get = (id: number): TopicRef | null | undefined => {
    const t = topics.find(id);
    return t ? refOf(t) : this.known.get(id);
  };

  /** 画出来时要一次: 本地没有就排进下一批。 */
  want(id: number): void {
    if (topics.find(id) || this.known.has(id) || this.queued.has(id)) return;
    this.queued.add(id);
    this.timer ??= setTimeout(() => void this.flush(), BATCH_MS);
  }

  /** 直接记下已知的号 (假数据截图与自测)。 */
  prime(refs: readonly TopicRef[], gone: readonly number[] = []): void {
    for (const id of gone) this.known.set(id, null);
    for (const r of refs) this.known.set(r.id, r);
    this.bump();
  }

  private async flush(): Promise<void> {
    this.timer = null;
    const ids = [...this.queued];
    this.queued.clear();
    if (!ids.length) return;
    try {
      const r = await api<TopicRefs>(`${PATH_TOPIC_REFS}?${TOPIC_REFS_Q}=${ids.join(",")}`);
      for (const id of ids) this.known.set(id, null);
      for (const x of r.refs) this.known.set(x.id, x);
    } catch {
      // 查失败不记, 下次画出来再试; 期间原样文字
    }
    this.bump();
  }

  private put(r: TopicRef): void {
    if (!this.known.has(r.id)) return;
    this.known.set(r.id, r);
    this.bump();
  }

  private bump(): void {
    this.version += 1;
    this.changed.emit();
  }
}

export const topicRefs = new TopicRefStore();

/** 悬浮卡的内容段 (#1838): 只读本地已有的议题 (列表里有, 打开过), 不发请求; 没有返回 undefined。 */
export const topicLocal = (id: number): Topic | undefined => topics.find(id);

/** 一个号的胶囊数据; 画出来时顺手要一次。 */
export function useTopicRef(id: number): TopicRef | null | undefined {
  const ver = () => topicRefs.version;
  useSyncExternalStore((fn) => topicRefs.changed.on(fn), ver, ver);
  useEffect(() => topicRefs.want(id), [id]);
  return topicRefs.get(id);
}
