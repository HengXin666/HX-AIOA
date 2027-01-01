import {
  PATH_CHAT_TOPIC,
  PATH_CHAT_TOPIC_ANCHOR,
  PATH_CHAT_TOPIC_CLOSE,
  PATH_CHAT_TOPIC_EDITS,
  PATH_CHAT_TOPIC_REVERT,
  PATH_CHAT_TOPICS,
  PATH_CTX_GRANT_ATTACH,
  TOPIC_Q,
  type Envelope,
  type Topic,
  type TopicAnchor,
  type TopicCreate,
  type TopicEdit,
  type TopicEdits,
  type TopicList,
  type TopicUnsortedItem,
  type TopicPatch,
  type TopicSaved,
  type TopicUnsortedAttach,
  type TopicUnsortedAttached,
} from "@hx-aioa/protocol";
import { useSyncExternalStore } from "react";
import { api, currentUser, fill } from "./auth";
import { chats } from "./chats";
import { Emitter } from "./emitter";
import { link } from "./link";
import { topicKind, topicOf, topicUnread } from "./topic-model";

// 议题数据 (#832, 接口 docs/api/topics.md): 每个群的议题列表, 打开过的议题 (卡, 议题里的消息, 改卡记录); 增量只认 ev 帧:
// 议题卡与结论消息是群消息 (data.topic, 同 id 原地重发 = upsert), 发进议题的消息带 topic。排序照服务端 (切点 topic.list.order), 端里不重排。
type Msg = Exclude<Envelope, { kind: "metric" }>;
// unsorted: 本群没挂议题的派活 (未归类视图, 服务端 topic.unsorted.list 列好, 只读)
export type TopicListState = { topics: Topic[]; hidden: number; all: boolean; unsorted: TopicUnsortedItem[] };
export type TopicDetail = { topic: Topic; messages: Msg[]; more: boolean; edits?: TopicEdit[] };
const SEEN_KEY = "aioa.topic.seen";
const PREVIEW_LIMIT = 30;

const seenLoad = (): Record<string, number> => {
  try {
    const v = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "{}") as unknown;
    return v && typeof v === "object" ? (v as Record<string, number>) : {};
  } catch {
    return {};
  }
};

function mergeMsgs(a: readonly Msg[], b: readonly Msg[]): Msg[] {
  const byId = new Map<string, Msg>();
  for (const m of [...a, ...b]) byId.set(m.id, m);
  return [...byId.values()].filter((m) => m.deleted?.mode !== "delete").sort((x, y) => x.seq - y.seq);
}

class TopicStore {
  readonly changed = new Emitter<void>();
  private lists = new Map<string, TopicListState>();
  private details = new Map<number, TopicDetail>();
  private loading = new Set<string>();
  private seen: Record<string, number> = seenLoad();
  private viewing: number | null = null;
  version = 0;

  attach(): () => void {
    return link.frames.on((f) => {
      if (f.t === "ev") this.onEvent(f.ev as Envelope);
    });
  }

  list = (channel: string): TopicListState | undefined => this.lists.get(channel);
  detail = (id: number): TopicDetail | undefined => this.details.get(id);
  /** 进行中的个数 (页头 议题 N): 列表到了用列表, 没到时为 undefined。 */
  openCount = (channel: string): number | undefined => this.lists.get(channel)?.topics.filter((t) => t.status === "open").length;
  find = (id: number): Topic | undefined => this.details.get(id)?.topic ?? [...this.lists.values()].flatMap((l) => l.topics).find((t) => t.id === id);

  /** 未读: 议题里别人发的, 晚于上次看; 议题里的消息还没取到时有新动静记 -1 (只画圆点)。 */
  unread(t: Topic): number {
    if (t.id === this.viewing) return 0;
    const at = this.seen[t.id] ?? t.at;
    const d = this.details.get(t.id);
    if (d) return topicUnread(d.messages, at, currentUser()?.id);
    return t.last > at ? -1 : 0;
  }

  /** 正在看这个议题: 未读清零, 记下时刻。 */
  view(id: number | null): void {
    this.viewing = id;
    if (id === null) return;
    this.seen = { ...this.seen, [id]: Date.now() };
    localStorage.setItem(SEEN_KEY, JSON.stringify(this.seen));
    this.bump();
  }

  /** 群的议题列表; all 连已结与放弃一起取。 */
  async load(channel: string, all = true): Promise<void> {
    const key = `l:${channel}:${all}`;
    if (this.loading.has(key)) return;
    this.loading.add(key);
    try {
      const r = await api<TopicList>(`${fill(PATH_CHAT_TOPICS, channel)}${all ? `?${TOPIC_Q.all}=1` : ""}`);
      this.lists.set(channel, { topics: r.topics, hidden: r.hidden, all, unsorted: r.unsorted ?? [] });
      this.bump();
    } finally {
      this.loading.delete(key);
    }
  }

  /** 打开议题: 议题卡 + 议题里最近一页; before 往前翻。 */
  async open(channel: string, id: number, before?: number, limit = PREVIEW_LIMIT): Promise<void> {
    const key = `d:${id}:${before ?? ""}`;
    if (this.loading.has(key)) return;
    this.loading.add(key);
    try {
      const q = new URLSearchParams({ [TOPIC_Q.limit]: String(limit), ...(before ? { [TOPIC_Q.before]: String(before) } : {}) });
      const r = await api<{ topic: Topic; messages: Envelope[] }>(`${fill(PATH_CHAT_TOPIC, channel, String(id))}?${q}`);
      const got = r.messages.filter((m): m is Msg => m.kind !== "metric");
      const have = this.details.get(id);
      this.details.set(id, { ...have, topic: r.topic, messages: mergeMsgs(have?.messages ?? [], got), more: got.length >= limit });
      this.upsert(r.topic);
    } finally {
      this.loading.delete(key);
    }
  }

  async edits(channel: string, id: number): Promise<void> {
    const r = await api<TopicEdits>(fill(PATH_CHAT_TOPIC_EDITS, channel, String(id)));
    const d = this.details.get(id);
    if (d) this.details.set(id, { ...d, edits: r.edits });
    this.bump();
  }

  async create(channel: string, body: TopicCreate): Promise<Topic> {
    const r = await api<TopicSaved>(fill(PATH_CHAT_TOPICS, channel), { method: "POST", body: JSON.stringify(body) });
    this.saved(r);
    return r.topic;
  }

  /** 未归类一行挂到议题 (#2594): 成功后就地从本群未归类去掉, 不重取列表。 */
  async attachUnsorted(channel: string, gid: string, topic: number): Promise<void> {
    const body: TopicUnsortedAttach = { topic };
    await api<TopicUnsortedAttached>(fill(PATH_CTX_GRANT_ATTACH, gid), { method: "POST", body: JSON.stringify(body) });
    const l = this.lists.get(channel);
    if (l) this.lists.set(channel, { ...l, unsorted: l.unsorted.filter((u) => u.gid !== gid) });
    this.bump();
  }

  async patch(channel: string, id: number, p: TopicPatch): Promise<void> {
    this.saved(await api<TopicSaved>(fill(PATH_CHAT_TOPIC, channel, String(id)), { method: "PATCH", body: JSON.stringify(p) }));
  }

  async close(channel: string, id: number, conclusion: string, status: "done" | "dropped" = "done"): Promise<void> {
    this.saved(await api<TopicSaved>(fill(PATH_CHAT_TOPIC_CLOSE, channel, String(id)), { method: "POST", body: JSON.stringify({ conclusion, status }) }));
  }

  async revert(channel: string, id: number, edit: number): Promise<void> {
    this.saved(await api<TopicSaved>(fill(PATH_CHAT_TOPIC_REVERT, channel, String(id), String(edit)), { method: "POST" }));
  }

  /** 放进议题…: 把一条群消息加进议题卡的引用 (原消息留在群流)。 */
  async addRef(channel: string, id: number, seq: number): Promise<void> {
    const t = this.find(id) ?? (await this.open(channel, id), this.find(id));
    if (!t) throw new Error("议题不在了");
    if (t.card.refs.includes(seq)) return;
    await this.patch(channel, id, { refs: [...t.card.refs, seq] });
  }

  /** 开成议题的默认起点与勾选 (切点 topic.anchor.collect, 服务端算)。 */
  anchor = (channel: string, quote?: number): Promise<TopicAnchor> => api<TopicAnchor>(`${fill(PATH_CHAT_TOPIC_ANCHOR, channel)}${quote ? `?${TOPIC_Q.quote}=${quote}` : ""}`);

  private saved(r: TopicSaved): void {
    this.upsert(r.topic);
    const d = this.details.get(r.topic.id);
    if (d && r.edits?.length) this.details.set(r.topic.id, { ...d, edits: [...(d.edits ?? []), ...r.edits.filter((e) => !d.edits?.some((x) => x.id === e.id))] });
    this.bump();
  }

  private upsert(t: Topic): void {
    const d = this.details.get(t.id);
    if (d) this.details.set(t.id, { ...d, topic: t });
    const l = this.lists.get(t.room);
    if (l) {
      const has = l.topics.some((x) => x.id === t.id);
      // 新开的排最前 (进行中, 最近动静最新), 其余原位换, 不在端里重排
      this.lists.set(t.room, { ...l, topics: has ? l.topics.map((x) => (x.id === t.id ? t : x)) : [t, ...l.topics] });
    }
    this.bump();
  }

  private onEvent(ev: Envelope): void {
    if (ev.kind === "metric") return;
    const t = topicKind(ev) ? topicOf(ev) : undefined;
    if (t) return this.upsert(t);
    const id = ev.topic;
    if (id === undefined) return;
    const d = this.details.get(id);
    if (d) {
      chats.noteMoved(d.messages.find((m) => m.id === ev.id), ev);
      const rest = d.messages.filter((m) => m.id !== ev.id);
      this.details.set(id, { ...d, messages: ev.deleted?.mode === "delete" ? rest : mergeMsgs(rest, [ev]), topic: { ...d.topic, last: Math.max(d.topic.last, ev.ts) } });
    }
    for (const [room, l] of this.lists) {
      if (!l.topics.some((x) => x.id === id)) continue;
      this.lists.set(room, { ...l, topics: l.topics.map((x) => (x.id === id ? { ...x, last: Math.max(x.last, ev.ts), count: x.count + (d?.messages.some((m) => m.id === ev.id) ? 0 : 1) } : x)) });
    }
    if (id === this.viewing) this.view(id);
    this.bump();
  }

  private bump(): void {
    this.version += 1;
    this.changed.emit();
  }
}

export const topics = new TopicStore();

/** 议题数据变了就重画。 */
export const useTopics = (): number => useSyncExternalStore((fn) => topics.changed.on(fn), () => topics.version);
