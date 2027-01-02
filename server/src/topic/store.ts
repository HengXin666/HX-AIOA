import { CTX_MENTION_PREFIX, type Envelope, type Topic, type TopicEdit, type TopicStatus } from "@hx-aioa/protocol";
import { ensureColumns, hasTable } from "../schema";
import type { TopicStatRow } from "../store";
import type { CardOver } from "../store-rev";
import { EdgeQueue, TOPIC_SNAP_V, patchCached, type Stale, type TopicEdgeIO, type TopicSnap } from "./edge";
import { type Cached, collectedBy, collectInto, dropOne, emptySum, ensureSum, FIRST_REPAIR, fold, mentioned, MENTION_COLLECT, MENTION_FILL, type Pend, pendingOf, readSums, retime, rowsOf, writeSum } from "./sum";

// 议题与改卡记录 (#830), 与群资料同一个 DO SQLite; 表在第一次用到议题时才建, 唤醒不多读
type TopicRow = { body: string };
type EditRow = { id: number; body: string };
// 改卡记录并进议题行 (#1583): edits 列存 { n 下一个 id, p 下一个归档段号, e 本段记录 }, 一次改卡只写议题这一行;
// 本段超过 EDIT_PART_BYTES 时整段移进 topic_log 一行, 防议题行越长越大; 老库的 topic_edit 行只读不写, id 在议题内接着往后编
type EditLog = { n: number; p: number; e: TopicEdit[] };
type LogRow = { edits: string | null };
const EDIT_PART_BYTES = 256 * 1024;
const LOG_DDL = "CREATE TABLE IF NOT EXISTS topic_log (topic INTEGER NOT NULL, part INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (topic, part)) WITHOUT ROWID";
const bytes = (s: string) => new TextEncoder().encode(s).length;
const bodyOf = (t: Topic) => JSON.stringify({ ...t, count: 0, people: undefined, peopleMore: undefined, mine: undefined });
/** EventStore.put 覆盖时删掉的旧行 (#1435), ments 是旧行的提及列表 (#1450)。 */
export type StatOld = { seq: number; ts: number; topic: number | null; gone: number | null; who: string | null; ments: string | null };

// 议题汇总写时累计 (#1418), 由 EventStore.put 调 statMove (#1435), 只认 topic 列非空的行; 每议题一行 topic_sum (见 sum.ts):
// 发进来的攒满 FLUSH_N 条才并进汇总写一次 (#1616), 之前的待并读时沿 ev_topic 现算; 原地改的回合卡当场改 last, 列表不再另读议题最新一条
const FLUSH_N = 8;
// 读缓存 (#1524): Hub 内存, 不落库; 按议题记汇总行与待并, 写路径当场改 (不作废); 太多时整个丢掉重来
const CACHE_TOPICS_MAX = 2_000;

const ctxOf = (ments: readonly string[] | null | undefined): string[] => [...new Set((ments ?? []).filter((m) => typeof m === "string" && m.startsWith(CTX_MENTION_PREFIX)))];
const parseMents = (raw: string | null): string[] => {
  try {
    const v: unknown = raw ? JSON.parse(raw) : null;
    return Array.isArray(v) ? ctxOf(v as string[]) : [];
  } catch {
    return [];
  }
};

// 改过卡的议题 (#1794) 按标记列 hc 建部分索引 (#1989): 原来按 card IS NOT NULL, 每次改卡 SET card 都连带重写一个索引行; hc 只在有无卡翻转时进 SET
const CARD_INDEX = "CREATE INDEX IF NOT EXISTS topic_hc ON topic (id) WHERE hc IS NOT NULL";
const GATE_PENDING = "json_extract(body, '$.gate.state') = 'pending'"; // 关卡待主人评审 (needMeOfGate): 部分索引只收这几行, "需要我" 不扫议题表
export const GATES_PENDING_SQL = `SELECT body FROM topic WHERE ${GATE_PENDING} AND status = 'open'`; // gatesPending: 全部群里关卡待评审且开着的议题, 走部分索引 topic_gate_pending (EXPLAIN 单测防退回扫全表)

/** 上线前建的库还挂着旧 ev 触发器, Hub 启动迁移删一次 (#1435)。 */
export function dropStatTriggers(sql: SqlStorage): void {
  for (const t of ["topic_stat_add", "topic_stat_drop", "topic_stat_edit"]) sql.exec(`DROP TRIGGER IF EXISTS ${t}`);
}

/** 议题表 (#1751): Hub 的 init 里第一次建表, 补列, 建汇总表 (topic_sum) 并回填一次; 请求里的 db() 照旧调, 跑过的由 SchemaVer 跳过。 */
export function topicSchema(sql: SqlStorage): void {
  if (!hasTable(sql, "topic")) {
    sql.exec("CREATE TABLE IF NOT EXISTS topic (id INTEGER PRIMARY KEY, room TEXT NOT NULL, status TEXT NOT NULL, body TEXT NOT NULL, edits TEXT, card TEXT, hc INTEGER)");
    sql.exec("CREATE INDEX IF NOT EXISTS topic_room ON topic (room, status)");
  } else if (ensureColumns(sql, "topic", [["edits", "TEXT"], ["card", "TEXT"], ["hc", "INTEGER"]]).has("hc")) sql.exec("UPDATE topic SET hc = 1 WHERE card IS NOT NULL");
  sql.exec(CARD_INDEX); // 改过卡的议题 (#1794): 议题卡叠加只查到改过的
  sql.exec(`CREATE INDEX IF NOT EXISTS topic_gate_pending ON topic (id) WHERE ${GATE_PENDING}`);
  sql.exec("DROP INDEX IF EXISTS topic_card");
  sql.exec(LOG_DDL);
  ensureSum(sql);
}

/** 已有多行汇总表的库补一次 (#1450): src 2 的被 @ 记录与悬空的 first; 表不在 (没建或已打包成 topic_sum) 就不做。 */
export function migrateStatV2(sql: SqlStorage): void {
  if (!hasTable(sql, "topic_stat") || !hasTable(sql, "topic")) return;
  sql.exec(MENTION_FILL);
  sql.exec(MENTION_COLLECT);
  sql.exec(FIRST_REPAIR);
}

export class TopicStore {
  private ready = false;
  private statReady = false;
  // 老库才有的逐条改卡记录表与归档段表, db() 里判一次
  private legacy = false;
  private parts = false;
  // 读缓存 (#1524): Web 打开会话就列一次议题; 群级议题表与按议题的汇总 (汇总行与库同步改, 待并没装着的读时从 ev 装) 分开管
  private readonly lists = new Map<string, { room: string; v: Topic[] | number }>();
  private readonly per = new Map<number, Cached>();
  // 按 id 读的议题正文 (#1861): 回调一回合要读同几个议题十几次, 议题表只经本类写 (put, commit, dropRoom), 写时跟着改
  private readonly bodies = new Map<number, string | null>();
  // 跨冷唤醒 (#23965): 议题 -> 群 (存边缘按群分), 本实例接过边缘的群, 接上前作废的, 排着回存的群
  private edge: TopicEdgeIO<Cached> | null = null;
  private eq: EdgeQueue | null = null;
  private readonly roomOf = new Map<number, string>();
  private readonly hasCard = new Map<number, boolean>(); // 议题有没有改过的卡 (#1989): 改卡时 hc 只在翻转时写
  private readonly tried = new Set<string>();
  private readonly stale = new Map<string, Stale>();
  private readonly saving = new Set<string>();

  constructor(private readonly sql: SqlStorage) {}

  /** Hub 接上边缘缓存 (#23965); 单测给假的。 */
  useEdge(edge: TopicEdgeIO<Cached> | null): this {
    this.edge = edge;
    this.eq = edge ? new EdgeQueue(edge) : null;
    return this;
  }

  edgeIdle(): Promise<unknown> {
    return this.eq?.idle() ?? Promise.resolve();
  }

  /** 列议题或读议题前 (#23965): 内存里没接过这个群就从边缘接上, 内存已有的不盖, 接上前作废的跳过; 每个实例每群一次。 */
  async warm(room: string): Promise<void> {
    if (!this.statReady) (this.per.clear(), this.lists.clear(), this.tried.clear()); // 唤醒后的第一次: 内存都不信 (单测模拟唤醒只改 statReady)
    this.stat();
    const { edge, eq } = this;
    if (!edge || !eq || this.tried.has(room)) return;
    this.tried.add(room);
    const epoch = eq.epoch;
    await eq
      .run(async () => {
        const gen = await eq.current();
        const s = await edge.get(room);
        const st = this.stale.get(room);
        this.stale.delete(room);
        if (epoch !== eq.epoch || !s || s.v !== TOPIC_SNAP_V || s.gen !== gen) return;
        if (!st?.lists) for (const [k, v] of s.lists) if (!this.lists.has(k)) this.lists.set(k, { room, v });
        for (const [id, c] of s.per) {
          if (st?.topics.has(id) || this.per.has(id)) continue;
          if (this.per.size >= CACHE_TOPICS_MAX) break;
          this.per.set(id, c);
          this.roomOf.set(id, room);
        }
        // 接上前作废过的: 同一步把边缘那份改掉, 不等下一次回存 (换实例也不会再接到旧的)
        if (st && (st.lists || s.per.some(([id]) => st.topics.has(id)))) await edge.put(room, this.snapOf(room, gen));
      })
      .catch(() => edge.drop(room).catch(() => undefined));
  }

  private snapOf(room: string, gen: string): TopicSnap<Cached> {
    const lists = [...this.lists].filter(([, x]) => x.room === room).map(([k, x]) => [k, x.v] as [string, Topic[] | number]);
    const per = [...this.per].filter(([id]) => this.roomOf.get(id) === room);
    return { v: TOPIC_SNAP_V, gen, lists, per };
  }

  // 群 room 的内存一份排队回存边缘 (只在接过边缘之后, 免得半份盖掉整份); 排着的合成一次
  private save(room: string): void {
    const { edge, eq } = this;
    if (!edge || !eq || !this.tried.has(room) || this.stale.has(room) || this.saving.has(room)) return;
    this.saving.add(room);
    const epoch = eq.epoch;
    void eq
      .run(async () => {
        this.saving.delete(room);
        const gen = await eq.current();
        if (epoch !== eq.epoch || this.stale.has(room)) return;
        await edge.put(room, this.snapOf(room, gen));
      })
      .catch(() => edge.drop(room).catch(() => undefined));
  }

  // 这个群在边缘的那份有东西作废了: 接过的改内存后回存; 没接过的先记下再接上 (接上时跳过它们)
  private touch(room: string, what: { topic?: number; lists?: boolean }): void {
    if (!this.edge || !this.statOn()) return;
    if (this.tried.has(room) && !this.stale.has(room)) return this.save(room);
    const st = this.stale.get(room) ?? { topics: new Set<number>(), lists: false };
    if (what.topic !== undefined) st.topics.add(what.topic);
    if (what.lists) st.lists = true;
    this.stale.set(room, st);
    if (!this.tried.has(room)) void this.warm(room);
  }

  // 议题在哪个群: 内存记着的, 否则读一行议题表
  private roomOfTopic(topic: number): string | null {
    const hit = this.roomOf.get(topic);
    if (hit !== undefined) return hit;
    const r = this.db().exec<{ room: string }>("SELECT room FROM topic WHERE id = ?", topic).toArray()[0]?.room ?? null;
    if (r !== null) this.roomOf.set(topic, r);
    return r;
  }

  private db(): SqlStorage {
    if (this.ready) return this.sql;
    topicSchema(this.sql);
    [this.legacy, this.parts] = [hasTable(this.sql, "topic_edit"), hasTable(this.sql, "topic_log")];
    this.ready = true;
    return this.sql;
  }

  // 汇总表由 topicSchema 在 init 里建好并回填 (#1751); 这里兜底, 建过的经 SchemaVer 判表 0 读
  private stat(): SqlStorage {
    const db = this.db();
    if (!this.statReady) (ensureSum(db), (this.statReady = true));
    return db;
  }

  /** 不知道怎么变了的议题 (#1524): 丢掉内存那份, 下次读库; null 是不知道哪些议题 (清群, 删群), 全部作废。 */
  forget(topic: number | null | undefined): void {
    if (topic === null) {
      this.per.clear();
      // 边缘里全部作废 (#23965): 换代号, 接过的群重新接 (新代里没有, 等于冷读)
      if (this.eq) (this.eq.renew(), this.tried.clear(), this.stale.clear());
    } else if (topic !== undefined) {
      this.per.delete(topic);
      if (!this.edge) return;
      const room = this.roomOfTopic(topic);
      if (room !== null) this.touch(room, { topic });
    }
  }

  // 议题表这个群整份变了 (删群, 清空): 群级缓存作废
  private forgetRoom(room: string): void {
    for (const [k, x] of this.lists) if (x.room === room) this.lists.delete(k);
    this.touch(room, { lists: true });
  }

  // 写了一条议题 (#1718): 已缓存的群级议题表与计数在内存里现算 (不再整份丢了重读), 再照旧回存边缘
  private patchRoom(t: Topic, was: TopicStatus | null): void {
    for (const [k, x] of this.lists) if (x.room === t.room) x.v = patchCached(k, x.v, JSON.parse(bodyOf(t)) as Topic, was);
    this.touch(t.room, { lists: true });
  }

  // 唤醒后的第一次 (statReady 还没置) 不信内存, 测试模拟唤醒也只改它
  private cachedList<T extends Topic[] | number>(room: string, key: string, load: () => T): T {
    if (!this.statReady) this.lists.clear();
    const hit = this.lists.get(key);
    if (hit) return hit.v as T;
    const v = load();
    this.lists.set(key, { room, v });
    this.save(room);
    return v;
  }

  /** 汇总表建了没有 (#1435): 没建时入库不记, 第一次列议题时回填; 老库还是多行汇总 (启动迁移前) 就当场打包。 */
  statOn(): boolean {
    if (!this.statReady && (hasTable(this.sql, "topic_sum") || hasTable(this.sql, "topic_stat"))) this.stat();
    return this.statReady;
  }

  // 一个议题的汇总: 内存有就用, 没有读 1 行
  private load(topic: number): Cached {
    let c = this.per.get(topic);
    if (!c) {
      if (this.per.size >= CACHE_TOPICS_MAX) this.per.clear();
      c = { s: readSums(this.sql, [topic]).get(topic) ?? emptySum() };
      this.per.set(topic, c);
    }
    return c;
  }

  // 待并: 没装着就沿 ev_topic 读水位之后的活消息; 没有水位 (老数据, 全部已算) 为空
  private pendOf(c: Cached, topic: number): Pend[] {
    return (c.p ??= c.s.w === null ? [] : pendingOf(this.sql, topic, c.s.w));
  }

  // 改过的汇总写回库 (每议题 1 行), 再排队回存边缘
  private persist(changed: ReadonlyMap<number, Cached>, touched: Iterable<number>): void {
    for (const [id, c] of changed) writeSum(this.sql, id, c.s);
    for (const id of new Set([...touched, ...changed.keys()])) this.touchTopic(id);
  }

  private touchTopic(topic: number): void {
    if (!this.edge) return;
    const room = this.roomOfTopic(topic);
    if (room !== null) this.touch(room, { topic });
  }

  /** 入库一条 (#1435): o 是删掉的旧行, n 是新行; 旧的在水位内减一条 (水位外从待并拿掉), 新的进待并 (攒满并进汇总); 再记与清被 @ 的外接令牌 (#1450)。 */
  statMove(o: StatOld | undefined, n: Envelope): void {
    if (!this.statOn()) return (this.forget(o?.topic ?? undefined), this.forget(n.topic ?? undefined));
    const changed = new Map<number, Cached>();
    const was = o && o.topic != null && o.gone == null && o.who != null ? { ...o, topic: o.topic, who: o.who } : null;
    const who = n.by ?? n.source?.id ?? null;
    const live = n.topic != null && (n.deleted?.at ?? null) === null && who != null;
    const cn = live ? this.load(n.topic!) : null;
    // 第一次攒的议题 (没有水位, 之前的都已算) 记水位为新消息的前一号
    if (cn && cn.s.w === null) (cn.s.w = n.seq - 1), (cn.p = []), changed.set(n.topic!, cn);
    if (was) {
      const c = this.load(was.topic);
      if (c.s.w === null || was.seq <= c.s.w) {
        if (dropOne(this.sql, c.s, was.topic, was.who, was.seq, was.ts)) changed.set(was.topic, c);
      } else if (c.p) c.p = c.p.filter((r) => r.seq !== was.seq);
    }
    if (cn) {
      const p = this.pendOf(cn, n.topic!);
      if (!p.some((x) => x.seq === n.seq)) p.push({ seq: n.seq, ts: n.ts, who: who!, name: n.source?.name ?? null, type: n.source?.type ?? null });
      if (p.length >= FLUSH_N) (fold(cn.s, p), (cn.p = []), changed.set(n.topic!, cn));
      for (const m of ctxOf(n.mentions)) if (!cn.s.m.includes(m)) (cn.s.m.push(m), changed.set(n.topic!, cn));
    }
    const touched = [o?.topic, n.topic].filter((x): x is number => x != null);
    if (o && o.gone == null) {
      const stay = n.deleted?.at != null || n.topic !== o.topic ? [] : ctxOf(n.mentions);
      // 旧行带的 @ 新行没了 (撤回, 换走, 改掉): 议题里再没活消息 @ 它就删; 群流消息则查收了它的议题 (少见, 扫一次议题表), 只动这几个议题
      const gone = parseMents(o.ments).filter((x) => !stay.includes(x));
      const topics = !gone.length ? [] : o.topic != null ? [o.topic] : collectedBy(this.sql, o.seq);
      for (const tp of topics) {
        const c = this.load(tp);
        for (const m of gone) if (c.s.m.includes(m) && !mentioned(this.sql, tp, m)) ((c.s.m = c.s.m.filter((x) => x !== m)), changed.set(tp, c));
        touched.push(tp);
      }
    }
    this.persist(changed, touched);
  }

  /** 原地改正文的进行中卡 (#1450): 新带上的 @ 记一笔; ts 跟着改 (在待并里改那一项, 已并进汇总推 last)。 */
  mentionAdd(topic: number, ev: Envelope, seq: number): void {
    if (!this.statOn() || ev.deleted) return this.forget(topic);
    const c = this.load(topic);
    let dirty = retime(c, ev, seq);
    for (const m of ctxOf(ev.mentions)) if (!c.s.m.includes(m)) (c.s.m.push(m), (dirty = true));
    this.persist(dirty ? new Map([[topic, c]]) : new Map(), [topic]);
  }

  /** 原地改了的一条 (回合卡落定, 表情): seq 不变, ts 可能变, 同 mentionAdd 只改 ts。 */
  inPlace(ev: Envelope): void {
    const topic = ev.topic;
    if (topic == null) return;
    if (!this.statOn()) return this.forget(topic);
    const c = this.load(topic);
    this.persist(retime(c, ev, ev.seq) ? new Map([[topic, c]]) : new Map(), [topic]);
  }

  /** 列出的议题的汇总行 (#1450): 发进来的按发送者 (topic 为议题), 收进来的按发送者 (topic 为空); 冷读每议题 1 行加待并。mention 给了 (外接令牌读) 标 mine。settled (结了的议题, #21337) 冷读装出的待并当场并进汇总写回, 之后冷读不再沿 ev_topic 重读。 */
  stats(ids: number[], mention?: string, room?: string, settled?: ReadonlySet<number>): { id: number; row: TopicStatRow }[] {
    if (!ids.length) return [];
    if (!this.statReady) this.per.clear();
    const db = this.stat();
    const miss = ids.filter((id) => !this.per.has(id));
    if (miss.length) {
      if (this.per.size + miss.length > CACHE_TOPICS_MAX) this.per.clear();
      const got = readSums(db, miss);
      for (const id of miss) this.per.set(id, { s: got.get(id) ?? emptySum() });
    }
    let loaded = miss.length > 0;
    const out: { id: number; row: TopicStatRow }[] = [];
    for (const id of ids) {
      const c = this.per.get(id) ?? this.load(id);
      const cold = !c.p;
      loaded ||= cold;
      out.push(...rowsOf(id, c.s, this.pendOf(c, id), mention));
      // 冷读才会装出待并; room 给了时下面整群回存边缘, 没给就按议题回存
      if (cold && c.p!.length && settled?.has(id)) (fold(c.s, c.p!), (c.p = []), writeSum(db, id, c.s), room === undefined && this.touchTopic(id));
    }
    if (room !== undefined && loaded) (miss.forEach((id) => this.roomOf.set(id, room)), this.save(room)); // 冷读装出的记上群并整群回存边缘, 换实例不再重读 (#2064)
    return out;
  }

  /** 新开的议题: 收进来的消息的发送者与被 @ 的外接令牌记一次。 */
  collect(id: number): void {
    this.stat();
    const c = this.load(id);
    collectInto(this.sql, c.s, id);
    this.persist(new Map([[id, c]]), []);
  }

  get(id: number): Topic | null {
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    let body = this.bodies.get(id);
    if (body === undefined) {
      if (this.bodies.size >= CACHE_TOPICS_MAX) this.bodies.clear();
      body = this.db().exec<TopicRow>("SELECT body FROM topic WHERE id = ?", id).toArray()[0]?.body ?? null;
      this.bodies.set(id, body);
    }
    return body === null ? null : (JSON.parse(body) as Topic);
  }

  /** 本群的议题; statuses 给了只取这几种状态 (走 topic_room 索引)。 */
  list(room: string, statuses?: readonly TopicStatus[]): Topic[] {
    const got = this.cachedList(room, `l\u0000${room}\u0000${statuses?.join(",") ?? "*"}`, () => {
      const rows = statuses
        ? this.db().exec<TopicRow>(`SELECT body FROM topic WHERE room = ? AND status IN (${statuses.map(() => "?").join(", ")})`, room, ...statuses)
        : this.db().exec<TopicRow>("SELECT body FROM topic WHERE room = ?", room);
      return rows.toArray().map((r) => JSON.parse(r.body) as Topic);
    });
    // 给拷贝, 调用方改不到缓存
    return got.map((t) => structuredClone(t));
  }

  gatesPending = (): Topic[] => this.db().exec<TopicRow>(GATES_PENDING_SQL).toArray().map((r) => JSON.parse(r.body) as Topic);

  /** 本群不在 statuses 里的议题有几个 (列表底部 "已结 N 个")。 */
  countOther(room: string, statuses: readonly TopicStatus[]): number {
    return this.cachedList(room, `c\u0000${room}\u0000${statuses.join(",")}`, () => this.db().exec<{ n: number }>(`SELECT COUNT(*) AS n FROM topic WHERE room = ? AND status NOT IN (${statuses.map(() => "?").join(", ")})`, room, ...statuses).one().n);
  }

  /** 存议题; count, last, 参与者与 mine 是读时现算的, 存的 last 只记改卡时间。 */
  put(t: Topic): void {
    this.patchRoom(t, null);
    this.bodies.set(t.id, bodyOf(t));
    this.db().exec("INSERT INTO topic (id, room, status, body) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET status = excluded.status, body = excluded.body", t.id, t.room, t.status, bodyOf(t));
  }

  /** 删群或清空 (#830): 本群在 before 之前开的议题 (id 是议题卡的根 seq) 与它们的改卡记录; 返回删掉的议题数。 */
  dropRoom(room: string, before = Number.MAX_SAFE_INTEGER): number {
    const db = this.db();
    this.forgetRoom(room), this.bodies.clear();
    this.forget(null);
    const of = "topic IN (SELECT id FROM topic WHERE room = ? AND id < ?)";
    if (this.legacy) db.exec(`DELETE FROM topic_edit WHERE ${of}`, room, before);
    if (this.parts) db.exec(`DELETE FROM topic_log WHERE ${of}`, room, before);
    // 汇总连议题一起删
    if (this.statOn()) db.exec(`DELETE FROM topic_sum WHERE ${of}`, room, before);
    return db.exec("DELETE FROM topic WHERE room = ? AND id < ?", room, before).rowsWritten;
  }

  private logOf(topic: number): EditLog | null {
    const raw = this.db().exec<LogRow>("SELECT edits FROM topic WHERE id = ?", topic).toArray()[0]?.edits;
    return raw ? (JSON.parse(raw) as EditLog) : null;
  }

  /** 群流里议题卡的当前内容 (#1622): 改卡后读时盖在卡上; 没改过或结了 (卡换了新 seq) 为 null。 */
  cardOf(topic: number): CardOver | null {
    // 只查改过卡的议题 (#1794): 走 topic_card 部分索引, 没改过的卡 (大多数) 查不到行, 不再每张卡读一行议题
    const raw = this.db().exec<{ card: string | null }>("SELECT card FROM topic INDEXED BY topic_hc WHERE hc IS NOT NULL AND id = ?", topic).toArray()[0]?.card;
    this.hasCard.set(topic, !!raw);
    return raw ? (JSON.parse(raw) as CardOver) : null;
  }

  /** 改卡落库 (#1583): 议题, 新记录与卡的当前内容 (#1622) 同一条 UPDATE; status 只在真变了时进 SET, 不动 topic_room 索引。返回带 id 的记录。 */
  commit(t: Topic, was: TopicStatus, edits: Omit<TopicEdit, "id">[], card: CardOver | null = null): TopicEdit[] {
    this.patchRoom(t, was);
    const db = this.db();
    const cur = this.logOf(t.id) ?? { n: this.legacyMax(t.id) + 1, p: 0, e: [] };
    const added = edits.map((e, i) => ({ ...e, id: cur.n + i }));
    let log: EditLog = { n: cur.n + added.length, p: cur.p, e: [...cur.e, ...added] };
    if (cur.e.length && bytes(JSON.stringify(log)) > EDIT_PART_BYTES) {
      if (!this.parts) db.exec(LOG_DDL);
      this.parts = true;
      db.exec("INSERT INTO topic_log (topic, part, body) VALUES (?, ?, ?)", t.id, cur.p, JSON.stringify(cur.e));
      log = { n: log.n, p: cur.p + 1, e: added };
    }
    const s = JSON.stringify(log);
    const c = card ? JSON.stringify(card) : null;
    this.bodies.delete(t.id);
    // 有无卡没变就不进 SET hc, 不动 topic_hc 索引 (#1989); 不知道就按主键读一行
    const had = this.hasCard.get(t.id) ?? db.exec<{ hc: number | null }>("SELECT hc FROM topic WHERE id = ?", t.id).toArray()[0]?.hc != null;
    const hc = had !== (c !== null) ? [c !== null ? 1 : null] : [];
    const st = t.status === was ? [] : [t.status];
    db.exec(`UPDATE topic SET ${st.length ? "status = ?, " : ""}body = ?, edits = ?, card = ?${hc.length ? ", hc = ?" : ""} WHERE id = ?`, ...st, bodyOf(t), s, c, ...hc, t.id);
    this.hasCard.set(t.id, c !== null);
    return added;
  }

  private legacyMax(topic: number): number {
    if (!this.legacy) return 0;
    return this.db().exec<{ m: number | null }>("SELECT MAX(id) AS m FROM topic_edit WHERE topic = ?", topic).one().m ?? 0;
  }

  /** 改卡记录按 id 排: 老库逐条的行, 归档段, 议题行里的本段。 */
  edits(topic: number): TopicEdit[] {
    const db = this.db();
    const old = this.legacy ? db.exec<EditRow>("SELECT id, body FROM topic_edit WHERE topic = ? ORDER BY id", topic).toArray().map((r) => ({ ...(JSON.parse(r.body) as Omit<TopicEdit, "id">), id: r.id })) : [];
    const parts = this.parts ? db.exec<{ body: string }>("SELECT body FROM topic_log WHERE topic = ? ORDER BY part", topic).toArray().flatMap((r) => JSON.parse(r.body) as TopicEdit[]) : [];
    return [...old, ...parts, ...(this.logOf(topic)?.e ?? [])];
  }

  edit(topic: number, id: number): TopicEdit | null {
    return this.edits(topic).find((e) => e.id === id) ?? null;
  }
}
