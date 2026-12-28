import type { AgentMemory, ChatAgent, ChatMeta, ChatPatch, Envelope, Favorite } from "@hx-aioa/protocol";
import { ChatReads } from "./chat-read";
import { FeedSignals } from "./feed-signals";
import { FeedVps } from "./feed-store";
import { OWNER_ID } from "./constants";
import { BindingStore } from "./topic/binding-store";
import { TopicStore } from "./topic/store";
import { MsgPinStore } from "./msg-pin/store";
import { ContextStore } from "./context/store";
import { SpaceStore } from "./space/store";
import { SNAP_TABLE, ensureColumns, hasTable, snapGet, snapPut } from "./schema";
import { LegacyUseStore } from "./legacy-use";

type MetaRow = { channel: string; body: string };
type MetaRevRow = MetaRow & { rev: number };
type FavRow = { seq: number; saved: number; body: string };
type AvatarRow = { mime: string; data: ArrayBuffer };

const MAX_FAVORITES = 2000;
// 整表副本没装时最多按群单查几个群, 再多就整表读 (#1449)
const ONE_MAX = 3;
// 预取一条语句最多几个群 (绑定参数上限 100)
const PRELOAD_BATCH = 50;
// 旧的全服务端一张收藏表, 第一次用收藏时整表归主账号
const LEGACY_FAV = "fav";
const STUB_TEXT = 200;
// 收藏只存引用和一句摘要, 原消息没了时显示
type FavStub = { id: string; ts: number; src: string; text: string; channel?: string };

function stubText(ev: Envelope): string {
  const d = ev.data as { title?: string; summary?: string };
  return (d.summary || d.title || "").slice(0, STUB_TEXT);
}

function stubEnvelope(s: FavStub, seq: number): Envelope {
  const ev = { id: s.id, seq, ts: s.ts, kind: "event", source: { id: "", name: s.src }, priority: "happening", data: { title: s.text, severity: "normal" } };
  return (s.channel ? { ...ev, channel: s.channel } : ev) as Envelope;
}

type KeyHit = { meta: ChatMeta; agent: ChatAgent };

// 群资料, 收藏 (存引用 + 一句摘要), 头像 (按内容哈希存, 永不变)
// 关掉要留 false 的开关: 外接 (#266), 范围 Agent 读本群 (#723)
const KEEP_FALSE: readonly string[] = ["ctx", "scopeRead"];

// 群资料整份快照 (#1995): [channel, body] 按库里顺序与版本
export const META_SNAP = "chat_meta";
type MetaSnap = { rev: number; rows: [string, string][] };
const isMetaSnap = (v: unknown): v is MetaSnap => typeof v === "object" && v !== null && typeof (v as MetaSnap).rev === "number" && Array.isArray((v as MetaSnap).rows);

export class ChatStore {
  readonly reads: ChatReads;
  // 信息流反馈信号 (#678), 与已读一样按账号存
  readonly signals: FeedSignals;
  // 信号与标签交 VPS 存 (#1441): 存量迁移状态与标签缓存
  readonly feed: FeedVps;
  // 群下的议题 (#830)
  readonly topics: TopicStore;
  // 原话绑定 (#2169)
  readonly bindings: BindingStore;
  // 群内消息置顶 (#1033), 不是群置顶偏好 pinned
  readonly msgPins: MsgPinStore;
  readonly context: ContextStore;
  // 作用域文件的索引与修订 (#2263)
  readonly space: SpaceStore;
  // 旧收消息入口的调用计量 (#1195)
  readonly legacy: LegacyUseStore;
  // Agent 最近活跃 (#129): 只在内存, 合进主人视图, 库里的旧于 6 小时才落一次 (#1400)
  readonly active = new Map<string, number>();
  // keyId -> 群, 第一次按 key 找 Agent 时建, 之后随写入增量更新
  private keys: Map<string, string> | null = null;
  // 群资料版本 (每行写入时取最大 rev + 1), GET /chats 的 ETag 用它; 不建索引 (索引会让每次写入多算一行), 每次唤醒扫一次, 与 metas 同一次全表读 (#1000)
  private revCache: number | null = null;
  // channel -> 原始 JSON (#1000): 唤醒后第一次全表读, 之后随 write / dropChat 增量更新; CLI 与客户端重连, 拉群列表都要全表, 不再每次读 C 行
  private metas: Map<string, string> | null = null;
  // 整表副本没装时按群单查的结果 (null = 没有这行, #1449): 收信这类只看一个群的入口冷唤醒读 1 行, 不扫整表
  private one = new Map<string, string | null>();
  // 新建了群 (#259 每个群都要有项目), 由项目模块接上
  onNewGroup?: (channel: string) => void;

  private favMigrated = false;

  constructor(
    private readonly sql: SqlStorage,
    private readonly ownerId: () => string = () => OWNER_ID,
  ) {
    sql.exec("CREATE TABLE IF NOT EXISTS chat_meta (channel TEXT PRIMARY KEY, body TEXT NOT NULL)");
    ensureColumns(sql, "chat_meta", [["rev", "INTEGER NOT NULL DEFAULT 0"]]);
    sql.exec(SNAP_TABLE);
    this.reads = new ChatReads(sql);
    this.signals = new FeedSignals(sql);
    this.feed = new FeedVps(sql);
    this.topics = new TopicStore(sql);
    this.bindings = new BindingStore(sql);
    this.msgPins = new MsgPinStore(sql);
    this.context = new ContextStore(sql);
    this.space = new SpaceStore(sql);
    this.legacy = new LegacyUseStore(sql);
    sql.exec("CREATE TABLE IF NOT EXISTS favorite (account TEXT NOT NULL, seq INTEGER NOT NULL, saved INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (account, seq))");
    sql.exec("CREATE TABLE IF NOT EXISTS avatar (id TEXT PRIMARY KEY, mime TEXT NOT NULL, data BLOB NOT NULL, created INTEGER NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS agent_memory (who TEXT PRIMARY KEY, text TEXT NOT NULL, updated INTEGER NOT NULL)");
  }

  /** Agent 的长期记忆, who 为来源 id (换 key 不丢)。 */
  memory(who: string): AgentMemory {
    const r = this.sql.exec<AgentMemory>("SELECT text, updated FROM agent_memory WHERE who = ?", who).toArray()[0];
    return r ? { text: r.text, updated: r.updated } : { text: "", updated: 0 };
  }

  /** 文字没变不写库 (#1887): updated 记的是文字最后一次变的时间, 原样返回。 */
  setMemory(who: string, text: string, now = Date.now()): AgentMemory {
    if (!text) return this.sql.exec("DELETE FROM agent_memory WHERE who = ?", who), { text, updated: 0 };
    const q = "INSERT INTO agent_memory (who, text, updated) VALUES (?, ?, ?) ON CONFLICT (who) DO UPDATE SET text = excluded.text, updated = excluded.updated WHERE agent_memory.text IS NOT excluded.text RETURNING updated";
    return this.sql.exec(q, who, text, now).toArray().length ? { text, updated: now } : this.memory(who);
  }

  // 每次重新解析: 调用方改了返回的对象也不会污染缓存
  chats(): ChatMeta[] {
    return [...this.load().values()].map((b) => this.feed.overlay(JSON.parse(b) as ChatMeta));
  }

  chat(channel: string): ChatMeta | null {
    // 走整表副本 (#1281): 表只有几十行, 唤醒后读一次; 原来副本没加载时每次按频道查, 一个闹钟查二十几遍
    // 副本没装时先按群单查 (每个群一次唤醒最多一次), 单查过 ONE_MAX 个群后整表读, 最坏比原来多读 ONE_MAX 行
    // 单查过或预取过的群直接用 (#1531), 不因别的群凑满 ONE_MAX 改成整表读
    const body = this.metas ? this.metas.get(channel) : this.one.has(channel) ? (this.one.get(channel) ?? undefined) : this.one.size >= ONE_MAX ? this.load().get(channel) : this.single(channel);
    return body ? this.feed.overlay(JSON.parse(body) as ChatMeta) : null;
  }

  /** 一批要判的群一次取齐 (#1531, 全局流补发与长轮询): 整表副本没装时按主键 IN 只读这几行, 之后 chat() 命中不再整表读。 */
  preload(channels: readonly string[]): void {
    if (this.metas) return;
    const want = [...new Set(channels)].filter((ch) => ch && !this.one.has(ch));
    for (let i = 0; i < want.length; i += PRELOAD_BATCH) {
      const part = want.slice(i, i + PRELOAD_BATCH);
      const got = new Map(this.sql.exec<{ channel: string; body: string }>(`SELECT channel, body FROM chat_meta WHERE channel IN (${part.map(() => "?").join(", ")})`, ...part).toArray().map((r) => [r.channel, r.body]));
      for (const ch of part) this.one.set(ch, got.get(ch) ?? null);
    }
  }

  /** 群资料版本: 任何一行写入都 +1, 存在行里, 休眠唤醒后照样对。 */
  rev(): number {
    if (this.revCache === null) this.load();
    return this.revCache ?? 0;
  }

  private single(channel: string): string | undefined {
    let body = this.one.get(channel);
    if (body === undefined) {
      body = this.sql.exec<{ body: string }>("SELECT body FROM chat_meta WHERE channel = ?", channel).toArray()[0]?.body ?? null;
      this.one.set(channel, body);
    }
    return body ?? undefined;
  }

  // 唤醒后第一次要版本或全表时读一次, 版本与群资料一起拿 (#1000): 原来 MAX(rev) 与全表各扫一遍, 每次唤醒 2C 行
  private load(): Map<string, string> {
    if (this.metas) return this.metas;
    // 冷唤醒 (#1995): 先读整份快照 1 行 (版本与各群资料, 库里顺序); 没有或坏了才整表读, 读完写回; 之后每次写资料就地更新快照
    const snap = snapGet(this.sql, META_SNAP, isMetaSnap);
    if (snap) {
      this.metas = new Map(snap.rows);
      this.one.clear();
      this.revCache ??= snap.rev;
      return this.metas;
    }
    const rows = this.sql.exec<MetaRevRow>("SELECT channel, body, rev FROM chat_meta").toArray();
    this.metas = new Map(rows.map((r) => [r.channel, r.body]));
    this.one.clear();
    this.revCache ??= rows.reduce((n, r) => Math.max(n, r.rev), 0);
    this.saveSnap();
    return this.metas;
  }

  private saveSnap(): void {
    if (this.metas) snapPut(this.sql, META_SNAP, { rev: this.revCache ?? 0, rows: [...this.metas] } satisfies MetaSnap);
  }

  /** 单个群的资料版本 (成员列表的 ETag 用), 没有资料行为 0。 */
  revOf(channel: string): number {
    return this.sql.exec<{ rev: number }>("SELECT rev FROM chat_meta WHERE channel = ?", channel).toArray()[0]?.rev ?? 0;
  }

  /** 按 key 找它所在的群与 Agent 资料, 不再每次扫全表。 */
  byKey(keyId: string): KeyHit | null {
    if (!this.keys) {
      this.keys = new Map();
      for (const m of this.chats()) for (const a of m.agents ?? []) this.keys.set(a.keyId, m.channel);
    }
    const ch = this.keys.get(keyId);
    const meta = ch ? this.chat(ch) : null;
    const agent = meta?.agents?.find((a) => a.keyId === keyId);
    return meta && agent ? { meta, agent } : null;
  }

  private write(meta: ChatMeta): void {
    const rev = this.rev() + 1;
    const body = JSON.stringify(this.feed.strip(meta));
    this.sql.exec("INSERT INTO chat_meta (channel, body, rev) VALUES (?, ?, ?) ON CONFLICT (channel) DO UPDATE SET body = excluded.body, rev = excluded.rev", meta.channel, body, rev);
    this.revCache = rev;
    // 原地更新 (#H1) 不换 rowid, 行留在原位; Map.set 同样留在原位, 全表读的顺序与库里一致
    this.metas?.set(meta.channel, body);
    this.saveSnap();
    if (!this.keys) return;
    for (const [k, ch] of this.keys) if (ch === meta.channel) this.keys.delete(k);
    for (const a of meta.agents ?? []) this.keys.set(a.keyId, meta.channel);
  }

  // 已读位置只前进, 多端同时上报时不会倒退
  patchChat(channel: string, patch: ChatPatch, now = Date.now()): ChatMeta {
    const cur = this.chat(channel) ?? { channel, updated: now };
    const next: ChatMeta = { ...cur, updated: now };
    // 删过的群再被设置 (重新建同名群) 就不再是墓碑
    if (Object.keys(patch).length) delete next.deleted;
    for (const [k, v] of Object.entries(patch)) {
      if (k === "read" && typeof v === "number" && v <= (cur.read ?? 0)) continue;
      // 其余 false 当清除
      if (v === null || v === "" || (v === false && !KEEP_FALSE.includes(k))) delete (next as Record<string, unknown>)[k];
      else (next as Record<string, unknown>)[k] = v;
    }
    this.write(next);
    return next;
  }

  replaceChat(meta: ChatMeta): void {
    this.write(meta);
  }

  /** 删掉整行 (群 id 迁移用, #201); 删群走 replaceChat 写墓碑。 */
  dropChat(channel: string): void {
    // 先取版本再删: 删掉的若是最大 rev 的那行, 删后再算会回退, ETag 撞上旧值
    const rev = this.rev() + 1;
    this.sql.exec("DELETE FROM chat_meta WHERE channel = ?", channel);
    this.msgPins.dropChannel(channel);
    this.context.dropChannel(channel);
    this.space.dropChannel(channel);
    this.revCache = rev;
    this.metas?.delete(channel);
    this.saveSnap();
    this.keys = null;
  }

  // 主账号 id 要等账号目录就绪才拿得到; 旧收藏表由 Hub 启动迁移搬一次 (#1751), 这里只兜底
  favs(): SqlStorage {
    if (this.favMigrated) return this.sql;
    if (hasTable(this.sql, LEGACY_FAV)) {
      this.sql.exec(`INSERT OR IGNORE INTO favorite (account, seq, saved, body) SELECT ?, seq, saved, body FROM ${LEGACY_FAV}`, this.ownerId());
      this.sql.exec(`DROP TABLE ${LEGACY_FAV}`);
    }
    this.favMigrated = true;
    return this.sql;
  }

  /**
   * 账号自己的收藏, 按引用: 每次读时按 id 取原消息的当前版本 (更新过的显示新内容, HTML / 附件原样);
   * 原消息被清空时 gone=true, 用收藏时留的小摘要兜底。旧数据存的是整条快照, 照样能当兜底。resolve 返回 undefined 的 (读不到的群) 不列。
   */
  async favorites(account: string, resolve: (id: string, seq: number, channel?: string) => Promise<Envelope | null | undefined>): Promise<Favorite[]> {
    const out: Favorite[] = [];
    for (const r of this.favs().exec<FavRow>("SELECT seq, saved, body FROM favorite WHERE account = ? ORDER BY saved DESC LIMIT ?", account, MAX_FAVORITES).toArray()) {
      const ref = JSON.parse(r.body) as Envelope | FavStub;
      const live = await resolve(ref.id, r.seq, ref.channel);
      if (live === undefined) continue;
      if (live && !live.deleted) out.push({ seq: r.seq, saved: r.saved, ev: live });
      else out.push({ seq: r.seq, saved: r.saved, ev: "kind" in ref ? ref : stubEnvelope(ref, r.seq), gone: true });
    }
    return out;
  }

  // 收藏的版本号: 条数, 最后修改时间, 以及消息库的头 (原消息变了也要让缓存失效)
  favoritesTag(account: string, head: number): string {
    const r = this.favs().exec<{ n: number; m: number | null }>("SELECT COUNT(*) AS n, MAX(saved) AS m FROM favorite WHERE account = ?", account).one();
    return `${r.n}-${r.m ?? 0}-${head}`;
  }

  addFavorite(account: string, ev: Envelope, now = Date.now()): Favorite {
    const stub: FavStub = { id: ev.id, ts: ev.ts, src: ev.source.name || ev.source.id, text: stubText(ev), ...(ev.channel ? { channel: ev.channel } : {}) };
    this.favs().exec("INSERT INTO favorite (account, seq, saved, body) VALUES (?, ?, ?, ?) ON CONFLICT (account, seq) DO UPDATE SET saved = excluded.saved, body = excluded.body", account, ev.seq, now, JSON.stringify(stub));
    return { seq: ev.seq, saved: now, ev };
  }

  removeFavorite(account: string, seq: number): boolean {
    return this.favs().exec("DELETE FROM favorite WHERE account = ? AND seq = ?", account, seq).rowsWritten > 0;
  }

  /** 原消息撤回或删除: 所有账号的这条收藏一起删, 返回收藏过它的账号。 */
  dropFavorite(seq: number): string[] {
    return this.favs().exec<{ account: string }>("DELETE FROM favorite WHERE seq = ? RETURNING account", seq).toArray().map((r) => r.account);
  }

  forgetFavorites(account: string): void {
    this.favs().exec("DELETE FROM favorite WHERE account = ?", account);
  }

  putAvatar(id: string, mime: string, data: ArrayBuffer, now = Date.now()): void {
    this.sql.exec("INSERT OR IGNORE INTO avatar (id, mime, data, created) VALUES (?, ?, ?, ?)", id, mime, data, now);
  }

  avatar(id: string): AvatarRow | null {
    return this.sql.exec<AvatarRow>("SELECT mime, data FROM avatar WHERE id = ?", id).toArray()[0] ?? null;
  }
}
