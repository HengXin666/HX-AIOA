import {
  PATH_CHAT,
  PATH_CHAT_MESSAGES,
  PATH_CHATS,
  PATH_EVENTS,
  QUERY_BEFORE,
  QUERY_KIND,
  QUERY_LIMIT,
  QUERY_SINCE,
  QUERY_STREAM,
  QUERY_UNREAD_AFTER,
  READ_FLUSH_MS, readAfterView,
  USER_SOURCE_PREFIX,
  mentionsUser,
  messageText,
  UNREAD_COUNT_MAX,
  type ChatList,
  type ChatMeta,
  type ChatPage,
  type ChatPatch,
  type Envelope,
  seqNow,
} from "@hx-aioa/protocol";
import { api, apiRaw, currentUser, fill } from "./auth";
import { cacheGet, cachePut } from "./cache";
import { CACHE_KEEP, CACHE_WRITE_DELAY_MS, DEVICE_PREFIX, MEMO_GROUP, PAGE_SIZE, RECENT_SIZE } from "./constants";
import { Emitter } from "./emitter";
import { link, type Frame } from "./link";
import { upload } from "./files";
import { Outbox } from "./outbox";
import { badgeFor, NONE, type Badge, type BadgeCount, type BadgeRule } from "./badge";
import { pushTail, recentOf, TAIL_KEEP } from "./chat-tail";
import { seenOf, unreadState, type UnreadGap } from "./unread";
import { inTopic, streamLasts, streamPage, streamPos } from "./topic-model";
// 表情反应 (#999 片2) 跟着聊天一起订推送, 群聊页还没打开时别人贴的也收得到
import "./reactions";

export type Message = Exclude<Envelope, { kind: "metric" }>;
// synced: 已和服务端最新一页对过; 之前显示的是本地缓存; gap: 服务端报的本地最早一条之前的未读; cursor: 已取到的原始最早 seq (含议题内消息), 往前翻从它开始
export type Thread = { items: Message[]; loaded: boolean; more: boolean; synced: boolean; gap?: UnreadGap; cursor?: number };
type Snapshot = { chats: ChatMeta[]; last: Record<string, Message | undefined>; version: number };
// base: 服务端未读基线 (#529) 按的已读位置与 head, 随列表一起缓存 (ETag 含 head, 304 时缓存的基线仍准)
type Base = { read: number; head: number };
type CachedList = { chats: ChatMeta[]; etag: string | null; last: Record<string, Message | undefined>; base?: Record<string, Base> };

// 与服务端 store.groupOf 同一规则: 没写 channel 的按来源名, 本机或本人发出的归备忘
export function groupOf(ev: Envelope): string | null {
  if (ev.kind === "metric") return null;
  if (ev.channel) return ev.channel;
  const id = ev.source.id;
  if (id.startsWith("android") || id.startsWith(DEVICE_PREFIX) || id.startsWith(USER_SOURCE_PREFIX)) return MEMO_GROUP;
  return ev.source.name || ev.source.id;
}

export const textOf = (m: Message): string => messageText(m.kind, m.data as { title?: string; summary?: string });

export const titleOf = (c: ChatMeta): string => c.title || c.channel;
// 撤回的消息换了新 seq, 仍按原位置排; 其余都按自己的 seq, 议题卡也是 (#904 主流严格按时间)
const posOf = (m: Message): number => streamPos(m);
// @ 我或 @全体: 协议 mentionsUser (#526), 与角标的 mention 同一个判法
export const mentionsMe = (m: Message): boolean => mentionsUser(m.mentions, currentUser()?.id);

class ChatStore {
  readonly changed = new Emitter<void>();
  readonly outbox = new Outbox(() => this.bump(), { send: (f, cid) => link.send(f, cid), upload });
  private snap: Snapshot = { chats: [], last: {}, version: 0 };
  private threads = new Map<string, Thread>();
  // 没有线程的群收到的最近几条 (#17754), 只在内存; 角标与需要我按它数, 不再只看最后一条
  private tails = new Map<string, Message[]>();
  private etag: string | null = null;
  // 每群服务端未读基线 (ChatMeta.unread) 是按哪个已读位置, 算到哪个 head 的; 已读变了就不再用
  private base = new Map<string, Base>();
  private head = 0;
  private ready: Promise<void> = Promise.resolve();
  private uid = "";
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  // 只在本机删掉的消息位置 (安卓 hideLocal): 翻页, 补拉, 推送都不再显示
  private hidden = new Set<number>();
  // 同一个群同时只翻一页: 滚到顶与内容不满一屏会连着要
  private paging = new Map<string, Promise<void>>();
  // 同 id 换了新 seq 的旧 seq → 新 seq (#2230), 只带旧 seq 的跳转入口按它找到当前那条; 只在内存
  private moved = new Map<number, number>();

  snapshot = (): Snapshot => this.snap;
  thread = (channel: string): Thread | undefined => this.threads.get(channel);
  /** 数角标 / 提醒用的消息: 线程, 或没打开过的群收到的最近几条加最后一条。 */
  recent = (channel: string): readonly Message[] => recentOf(this.threads.get(channel)?.items, this.tails.get(channel), this.snap.last[channel]);
  meta = (channel: string): ChatMeta | undefined => this.snap.chats.find((c) => c.channel === channel);
  /** seq 现在是哪一条 (#2230): 换过新 seq 的一路换到最新, 没换过的原样。 */
  seqNow = (seq: number): number => seqNow(this.moved, seq);
  /** 群流或议题里同 id 的旧条换了新 seq 时记一笔。 */
  noteMoved(prev: Message | undefined, ev: Envelope): void {
    if (prev && prev.id === ev.id && prev.seq !== ev.seq) this.moved.set(prev.seq, ev.seq);
  }

  attach(): () => void {
    this.uid = currentUser()?.id ?? "";
    this.ready = this.restore();
    const off = link.frames.on((f) => this.onFrame(f));
    return () => {
      off();
      this.reset();
    };
  }

  // 置顶在前, 其余按最后一条消息 (没有就按群资料更新时间) 倒序
  ordered(): ChatMeta[] {
    const at = (c: ChatMeta) => this.snap.last[c.channel]?.ts ?? c.updated;
    return [...this.snap.chats].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || at(b) - at(a));
  }

  // 已知的最新事件位置 (welcome 与新事件推进), 总览按它往前取一段历史
  latest(): number {
    return this.head;
  }

  /** 会话角标 (#527 唯一来源): 条数 (与会话内浮条同一算法), 准不准, 有没有未读的 @ 我, 提醒数, 免打扰; 界面与总数只读它。 */
  badge(channel: string, rule: BadgeRule): Badge {
    const c = this.meta(channel);
    return c ? badgeFor(c, this.recent(channel), rule, currentUser()?.id, this.count(c)) : NONE;
  }

  // 未读条数与准不准 (只给 badge 用), 与会话内浮条同一算法:
  // 打开过 (已同步) 的群按本地线程; 否则以服务端基线为准 (#529), 加上基线之后收到的, 数到上限就是下限, 基线的 @ 我并进角标; 已读变了退回本地
  // 只有最近几条时存满了就只是下限; 没缓存但有新消息时 n = -1, badge 写成下限
  private count(c: ChatMeta): BadgeCount {
    const read = c.read ?? 0;
    const t = this.threads.get(c.channel);
    const me = currentUser()?.id;
    const tail = this.tails.get(c.channel) ?? [];
    const b = this.base.get(c.channel);
    const viaBase = b && b.read === read && !(t?.synced && t.items.length) ? b : undefined;
    if (viaBase || t?.items.length) {
      // 基线之后收到的 (线程或尾巴里 seq > 基线 head 的) 与本地线程同一算法数
      const src = viaBase ? (t?.items.length ? t.items : tail).filter((m) => m.seq > viaBase.head) : t!.items;
      const st = unreadState(src.map((m) => seenOf(m, me)), read, viaBase ? false : t!.more, viaBase ? undefined : t!.gap);
      if (!viaBase) return { n: st.count, exact: st.exact };
      const n = Math.min(UNREAD_COUNT_MAX, (c.unread ?? 0) + st.count);
      return { n, exact: n < UNREAD_COUNT_MAX, mention: Boolean(c.mention) };
    }
    const n = tail.filter((m) => m.seq > read && m.by !== me && !m.deleted).length;
    if (n) return { n, exact: tail.length < TAIL_KEEP };
    const last = this.snap.last[c.channel];
    return { n: last && last.seq > read && last.by !== me ? -1 : 0, exact: true };
  }

  // 会话列表带 ETag, 没变时 304 不读全表; 只在连上与收到 chat_sync 时拉
  async loadChats(): Promise<void> {
    await this.ready;
    const r = await apiRaw<ChatList>(PATH_CHATS, { headers: this.etag ? { "if-none-match": this.etag } : {} });
    if (r.status === 304 || !r.data) return;
    this.etag = r.etag;
    const head = r.data.head;
    this.base.clear();
    if (head !== undefined) for (const c of r.data.chats) this.base.set(c.channel, { read: c.read ?? 0, head });
    this.publish(r.data.chats.filter((c) => !c.deleted));
  }

  // limit: 跳到没加载的引用时一次多取 (#2118), 平时一页 PAGE_SIZE
  loadThread(channel: string, limit = PAGE_SIZE): Promise<void> {
    const run = this.paging.get(channel) ?? this.pageThread(channel, limit).finally(() => this.paging.delete(channel));
    this.paging.set(channel, run);
    return run;
  }

  private async pageThread(channel: string, limit: number): Promise<void> {
    // 页前未读按打开那一刻的已读位置数: 打开会话随即把已读推到最新, 所以在等缓存之前取; 往前翻页沿用第一页的
    const early = this.threads.get(channel)?.gap?.after ?? this.readOf(channel);
    await this.ready;
    const after = early ?? this.readOf(channel);
    const t = this.threads.get(channel);
    if (t?.synced && !t.more) return;
    const older = Boolean(t?.synced && t.items.length);
    let before = older ? (t!.cursor ?? posOf(t!.items[0]!)) : Number.MAX_SAFE_INTEGER;
    const unreadQ = after === undefined ? "" : `&${QUERY_UNREAD_AFTER}=${after}`;
    // 只要群流 (#1326): 议题内消息服务端不读回来, 一个请求就是一页; 游标与到没到头按服务端回的原始条数, 本机去掉的几条不影响
    const r = await apiRaw<ChatPage>(`${fill(PATH_CHAT_MESSAGES, channel)}?${QUERY_BEFORE}=${before}&${QUERY_LIMIT}=${limit}&${QUERY_STREAM}=1${unreadQ}`);
    const page = streamPage(r.data?.messages ?? [], limit, (m) => m.deleted?.mode !== "delete" && !this.isHidden(m));
    const got: Message[] = page.shown;
    const full = page.more;
    const n = r.data?.unreadBefore;
    if (page.cursor !== undefined) before = page.cursor;
    const have = this.threads.get(channel)?.items ?? [];
    let keep = have;
    if (!older && got.length) {
      // 最新一页满了, 和缓存之间可能有缺口, 只留这页之后的; 不满说明这就是全部
      const first = got[0]!.seq;
      const lastSeq = got[got.length - 1]!.seq;
      keep = full ? have.filter((m) => m.seq >= first) : have.filter((m) => m.seq > lastSeq);
    }
    this.tails.delete(channel);
    this.threads.set(channel, { items: mergeSeq(got, keep), loaded: true, more: full, synced: true, cursor: before, ...(after !== undefined && n !== undefined ? { gap: { after, n } } : {}) });
    this.saveThread(channel);
    // 先放开再通知: 画完发现还不满一屏会马上要下一页, 不能拿到这次已经结束的
    this.paging.delete(channel);
    this.bump();
  }

  async patch(channel: string, p: ChatPatch): Promise<void> {
    const r = await api<{ chat: ChatMeta }>(fill(PATH_CHAT, channel), { method: "PATCH", body: JSON.stringify(p) });
    if (r?.chat) this.upsert(r.chat);
  }

  // 整群标已读 (列表 "标为已读", 通知上的 "标为已读", 信息流与邮件这类没有逐条上屏的会话): 推到最后一条。upTo: 通知上那条的 seq (本地可能还没收到)
  markRead(channel: string, upTo = 0): void {
    const t = this.threads.get(channel);
    this.readTo(channel, Math.max(t?.items[t.items.length - 1]?.seq ?? 0, this.snap.last[channel]?.seq ?? 0, upTo));
  }

  // 上屏即读 (#530, 规则 3): 已读位置推到看到的那条, 只前进; 本地立刻生效, READ_FLUSH_MS 内的多次前进合并成一次上报
  readTo(channel: string, seq: number): void {
    const c = this.meta(channel);
    const top = readAfterView(c?.read ?? 0, [seq]);
    if (!c || top <= (c.read ?? 0)) return;
    this.upsert({ ...c, read: top }, false);
    const key = `read:${channel}`;
    clearTimeout(this.timers.get(key));
    const flush = () => void api(fill(PATH_CHAT, channel), { method: "PATCH", body: JSON.stringify({ read: top }) }).catch(() => undefined);
    this.timers.set(key, setTimeout(() => { this.timers.delete(key); flush(); }, READ_FLUSH_MS));
  }

  // 非管理员删除 = 只从本机删 (#416): 不发服务端, 群里别人照样能看到
  hideLocal(channel: string, seqs: number[]): void {
    for (const s of seqs) this.hidden.add(s);
    const t = this.threads.get(channel);
    if (t) {
      this.threads.set(channel, { ...t, items: t.items.filter((m) => !this.isHidden(m)) });
      this.saveThread(channel);
    }
    const last = this.snap.last[channel];
    if (last && this.isHidden(last)) this.snap = { ...this.snap, last: { ...this.snap.last, [channel]: this.threads.get(channel)?.items.at(-1) } };
    if (this.uid) void cachePut(this.key("hidden"), [...this.hidden]);
    this.saveList();
    this.bump();
  }

  // topic: 发进议题 (#832), 群流不显示
  send(channel: string, text: string, extra: { reply?: Message; mentions?: string[]; topic?: number } = {}): void {
    this.outbox.send(channel, text, extra);
  }

  // 一批附件: 上传并行, 按选的顺序发; text / mentions 只跟第一张走 (输入框带图发送, #1312), 引用与议题每张都带
  sendFiles(channel: string, files: File[], extra: { reply?: Message; text?: string; mentions?: string[]; topic?: number } = {}): void {
    const { text, mentions, ...each } = extra;
    let prev: Promise<void> | undefined;
    files.forEach((f, i) => {
      prev = this.outbox.sendFile(channel, f, i === 0 ? { ...each, text, mentions } : each, prev);
    });
  }

  // 首次连上拉最近一批事件, 给列表补每个会话的最后一条; 只有主人能读全量事件
  private async loadRecent(): Promise<void> {
    if (currentUser()?.role !== "owner" || this.head === 0) return;
    const since = Math.max(0, this.head - RECENT_SIZE);
    const r = await apiRaw<{ events: Envelope[] }>(`${PATH_EVENTS}?${QUERY_SINCE}=${since}&${QUERY_LIMIT}=${RECENT_SIZE}&${QUERY_KIND}=event`);
    const last = streamLasts(this.snap.last);
    for (const ev of r.data?.events ?? []) {
      const g = groupOf(ev);
      if (!g || ev.kind === "metric" || ev.deleted || this.isHidden(ev) || inTopic(ev) !== undefined) continue;
      if ((last[g]?.seq ?? 0) < ev.seq) last[g] = ev;
      if (!this.threads.has(g)) this.tails.set(g, pushTail(this.tails.get(g), ev));
    }
    this.snap = { ...this.snap, last, version: this.snap.version + 1 };
    this.saveList();
    this.changed.emit();
  }

  private onFrame(f: Frame): void {
    switch (f.t) {
      case "welcome": {
        const first = this.head === 0;
        this.head = Number(f.head) || 0;
        if (f.resync) this.dropThreads();
        else if (f.trunc) this.unsyncThreads();
        void this.loadChats().catch(() => undefined);
        if (first || f.trunc) void this.loadRecent().catch(() => undefined);
        return;
      }
      case "ev":
        return this.onEvent(f.ev as Envelope);
      case "sent":
        return this.outbox.sent(String(f.cid));
      case "chat_sync":
        if (f.topic !== "chats") return;
        if (f.chat) {
          // chat_sync 不带未读基线 (#529): 沿用 GET /chats 给的, 基线按的已读位置变了 count() 自己退回本地算
          const c = f.chat as ChatMeta;
          const old = this.meta(c.channel);
          return this.upsert(old?.unread === undefined ? c : { ...c, unread: old.unread, ...(old.mention ? { mention: old.mention } : {}), ...(old.unreadAt !== undefined ? { unreadAt: old.unreadAt } : {}) });
        }
        return void this.loadChats().catch(() => undefined);
      case "chat_read": {
        const c = this.meta(String(f.channel));
        if (c && Number(f.read) > (c.read ?? 0)) this.upsert({ ...c, read: Number(f.read) }, false);
        return;
      }
      // Agent 活跃时间 (#129): 只改内存; 漏了它, 重新接入后 Agent 用新密钥发了消息, 界面还停在 "新密钥还没被用过" (#201)
      case "agent_active": {
        const c = this.meta(String(f.channel));
        const at = Number(f.active);
        if (!c?.agents?.some((a) => a.keyId === f.keyId && at > (a.active ?? 0))) return;
        this.upsert({ ...c, agents: c.agents.map((a) => (a.keyId === f.keyId ? { ...a, active: at } : a)) }, false);
        return;
      }
    }
  }

  private onEvent(ev: Envelope): void {
    if (ev.seq > this.head) this.head = ev.seq;
    const g = groupOf(ev);
    if (!g || ev.kind === "metric" || this.isHidden(ev)) return;
    if (ev.cid) this.outbox.arrived(ev.cid);
    // 发进议题的消息 (#832) 由 core/topics 收, 群流与会话列表的最后一条都不算它
    if (inTopic(ev) !== undefined) return;
    const t = this.threads.get(g);
    const last0 = this.snap.last[g];
    this.noteMoved((t?.items ?? this.tails.get(g))?.find((m) => m.id === ev.id) ?? (last0?.id === ev.id ? last0 : undefined), ev);
    if (t) {
      const rest = t.items.filter((m) => m.id !== ev.id);
      this.threads.set(g, { ...t, items: ev.deleted?.mode === "delete" ? rest : mergeSeq([ev], rest) });
      this.saveThread(g);
    } else this.tails.set(g, pushTail(this.tails.get(g), ev));
    const last = { ...this.snap.last, [g]: ev.deleted ? this.snap.last[g] : ev };
    const known = this.snap.chats.some((c) => c.channel === g);
    this.snap = { ...this.snap, last, version: this.snap.version + 1 };
    this.saveList();
    if (!known) void this.loadChats().catch(() => undefined);
    this.changed.emit();
  }

  private upsert(chat: ChatMeta, save = true): void {
    if (chat.deleted) {
      this.threads.delete(chat.channel);
      this.tails.delete(chat.channel);
      return this.publish(this.snap.chats.filter((c) => c.channel !== chat.channel), save);
    }
    const t = this.threads.get(chat.channel);
    if (t && chat.cleared) {
      this.threads.set(chat.channel, { ...t, items: t.items.filter((m) => m.seq > (chat.cleared ?? 0)) });
      this.saveThread(chat.channel);
    }
    const has = this.snap.chats.some((c) => c.channel === chat.channel);
    const chats = has ? this.snap.chats.map((c) => (c.channel === chat.channel ? chat : c)) : [...this.snap.chats, chat];
    this.publish(chats, save);
  }

  private publish(chats: ChatMeta[], save = true): void {
    this.snap = { ...this.snap, chats, version: this.snap.version + 1 };
    if (save) this.saveList();
    this.changed.emit();
  }

  private bump(): void {
    this.snap = { ...this.snap, version: this.snap.version + 1 };
    this.changed.emit();
  }

  private key = (k: string) => `u:${this.uid}:${k}`;
  private readOf = (channel: string): number | undefined => {
    const c = this.meta(channel);
    return c ? (c.read ?? 0) : undefined;
  };
  private isHidden = (m: Envelope): boolean => this.hidden.has(posOf(m as Message));

  // 先把上次的列表与每个群最近的消息读出来, 首屏不等网络
  private async restore(): Promise<void> {
    if (!this.uid) return;
    for (const s of (await cacheGet<number[]>(this.key("hidden"))) ?? []) this.hidden.add(s);
    const list = await cacheGet<CachedList>(this.key("chats"));
    if (!list) return;
    this.etag = list.etag;
    for (const [ch, b] of Object.entries(list.base ?? {})) this.base.set(ch, b);
    const last = streamLasts(list.last);
    await Promise.all(
      list.chats.map(async (c) => {
        const items = (await cacheGet<Message[]>(this.key(`t:${c.channel}`)))?.filter((m) => inTopic(m) === undefined && !this.isHidden(m));
        if (!items?.length || this.threads.has(c.channel)) return;
        this.threads.set(c.channel, { items, loaded: false, more: true, synced: false });
        const end = items[items.length - 1]!;
        if (!last[c.channel] || last[c.channel]!.seq < end.seq) last[c.channel] = end;
      }),
    );
    if (this.snap.chats.length) return;
    this.snap = { chats: list.chats, last, version: this.snap.version + 1 };
    this.changed.emit();
  }

  private later(k: string, fn: () => void): void {
    if (this.timers.has(k)) return;
    this.timers.set(
      k,
      setTimeout(() => {
        this.timers.delete(k);
        fn();
      }, CACHE_WRITE_DELAY_MS),
    );
  }

  private saveList(): void {
    if (!this.uid) return;
    this.later("list", () => void cachePut(this.key("chats"), { chats: this.snap.chats, etag: this.etag, last: this.snap.last, base: Object.fromEntries(this.base) } satisfies CachedList));
  }

  private saveThread(channel: string): void {
    if (!this.uid) return;
    this.later(`t:${channel}`, () => {
      const t = this.threads.get(channel);
      if (t) void cachePut(this.key(`t:${channel}`), t.items.slice(-CACHE_KEEP));
    });
  }

  // 重连补拉被截断 (#531): 本次打开过 (已同步) 的会话标未同步并重拉最新一页, 与缓存之间的缺口按 pageThread 的规则丢掉; 没打开过的等打开时再拉
  private unsyncThreads(): void {
    this.tails.clear();
    const open = [...this.threads].filter(([, t]) => t.synced).map(([ch]) => ch);
    for (const ch of open) this.threads.set(ch, { ...this.threads.get(ch)!, synced: false });
    for (const ch of open) void this.loadThread(ch).catch(() => undefined);
    this.bump();
  }

  private dropThreads(): void {
    for (const ch of this.threads.keys()) void cachePut(this.key(`t:${ch}`), []);
    this.threads.clear();
    this.tails.clear();
  }

  private reset(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    this.threads.clear();
    this.tails.clear();
    this.hidden.clear();
    this.moved.clear();
    this.outbox.clear();
    this.snap = { chats: [], last: {}, version: this.snap.version + 1 };
    this.etag = null;
    this.base.clear();
    this.head = 0;
    this.uid = "";
  }
}

function mergeSeq(a: Message[], b: Message[]): Message[] {
  const byId = new Map<string, Message>();
  for (const m of [...b, ...a]) byId.set(m.id, m);
  return [...byId.values()].sort((x, y) => posOf(x) - posOf(y));
}

export const chats = new ChatStore();
