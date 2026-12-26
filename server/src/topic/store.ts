import { CTX_MENTION_PREFIX, type Envelope, type Topic, type TopicEdit, type TopicStatus } from "@hx-aioa/protocol";
import { ensureColumns, hasTable } from "../schema";
import type { TopicStatRow } from "../store";
import type { CardOver } from "../store-rev";
import { EdgeQueue, TOPIC_SNAP_V, patchCached, type Stale, type TopicEdgeIO, type TopicSnap } from "./edge";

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
type StatRow = Omit<TopicStatRow, "topic" | "mine"> & { topic: number; src: number };
type TipRow = { topic: number; ts: number; who: string | null; name: string | null; type: string | null };
/** EventStore.put 覆盖时删掉的旧行 (#1435), ments 是旧行的提及列表 (#1450)。 */
export type StatOld = { seq: number; ts: number; topic: number | null; gone: number | null; who: string | null; ments: string | null };

// 议题汇总写时累计 (#1418): 列表原来每次把议题里全部消息与收进来的消息整段读一遍; 改成按 (议题, 发送者) 累计,
// 只认 topic 列非空的行, 群流与邮件入库不算。src 0 发进议题的, 1 开议题时收进来的 (收进来的集合开议题后不变, 开时算一次)
// #1435: 不挂 ev 触发器, 由 EventStore.put 调 statMove; 同议题同发送者的覆盖不加减, 只在删到首条时沿 ev_topic 改 first
// #1450: 列表不再逐发送者核 ev, 只读汇总行加每个议题最新一条; src 2 记议题里 (含收进来的) 被 @ 过的外接令牌, 外接令牌读的 mine 也走汇总
const WHO = (r: string) => `COALESCE(json_extract(${r}.body, '$.by'), json_extract(${r}.body, '$.source.id'))`;
const NAME = (r: string) => `json_extract(${r}.body, '$.source.name')`;
const TYPE = (r: string) => `json_extract(${r}.body, '$.source.type')`;
// 提及列表文本里找带引号的 mention, 与原读时现算的 mine 同一判法
const HAS = (r: string) => `instr(COALESCE(json_extract(${r}.body, '$.mentions'), ''), ?) > 0`;
const CTX_ONLY = `substr(m.value, 1, ${CTX_MENTION_PREFIX.length}) = '${CTX_MENTION_PREFIX}'`;
const SRC_MENTION = 2;
const OWN = "topic = ? AND src = 0 AND who = ?";
// 删到该发送者的首条或末条时, 沿 ev_topic (topic, seq) 找相邻的一条补上, 不整段重扫
const NEXT_OF = (dir: "ASC" | "DESC", col: string) =>
  `(SELECT e.${col} FROM ev e WHERE e.topic = ?${dir === "ASC" ? " AND e.seq > ?" : ""} AND e.gone IS NULL AND ${WHO("e")} = ? ORDER BY e.seq ${dir} LIMIT 1)`;
const FIRST_NEXT = `UPDATE topic_stat SET first = ${NEXT_OF("ASC", "seq")} WHERE ${OWN} AND first = ?`;
const STAT_DDL = "CREATE TABLE IF NOT EXISTS topic_stat (topic INTEGER NOT NULL, src INTEGER NOT NULL, who TEXT NOT NULL, name TEXT, type TEXT, n INTEGER NOT NULL, last INTEGER NOT NULL, first INTEGER NOT NULL, PRIMARY KEY (topic, src, who)) WITHOUT ROWID";
const MENTION_ADD = `INSERT OR IGNORE INTO topic_stat VALUES (?, ${SRC_MENTION}, ?, NULL, NULL, 1, 0, ?)`;
// 一个外接令牌在这些议题里不再被任何活消息 (发进来的与收进来的) @ 时删掉; 只在撤回或换走时跑, 扫这个议题可以接受
const MENTION_DROP = (topics: string) =>
  `DELETE FROM topic_stat WHERE src = ${SRC_MENTION} AND who = ? AND topic IN (${topics}) AND NOT EXISTS (SELECT 1 FROM ev e WHERE e.topic = topic_stat.topic AND e.gone IS NULL AND ${HAS("e")}) AND NOT EXISTS (SELECT 1 FROM topic t JOIN json_each(t.body, '$.collected') j JOIN ev e ON e.seq = j.value WHERE t.id = topic_stat.topic AND e.gone IS NULL AND ${HAS("e")})`;
const COLLECTED_BY = "SELECT t.id FROM topic t JOIN json_each(t.body, '$.collected') j WHERE j.value = ?";
const OWN_FILL = `INSERT OR IGNORE INTO topic_stat SELECT topic, 0, ${WHO("ev")} AS w, ${NAME("ev")}, ${TYPE("ev")}, COUNT(*), MAX(ts), MIN(seq) FROM ev WHERE topic IS NOT NULL AND gone IS NULL GROUP BY topic, w`;
const COLLECT = (from: string) =>
  `INSERT OR IGNORE INTO topic_stat SELECT t.id, 1, ${WHO("e")} AS w, ${NAME("e")}, ${TYPE("e")}, 0, 0, MIN(e.seq) FROM ${from} JOIN json_each(t.body, '$.collected') j JOIN ev e ON e.seq = j.value WHERE e.gone IS NULL GROUP BY t.id, w`;
const MENTION_FILL = `INSERT OR IGNORE INTO topic_stat SELECT e.topic, ${SRC_MENTION}, m.value AS w, NULL, NULL, 1, 0, MIN(e.seq) FROM ev e JOIN json_each(e.body, '$.mentions') m WHERE e.topic IS NOT NULL AND e.gone IS NULL AND ${CTX_ONLY} GROUP BY e.topic, w`;
const MENTION_COLLECT = (from: string) =>
  `INSERT OR IGNORE INTO topic_stat SELECT t.id, ${SRC_MENTION}, m.value AS w, NULL, NULL, 1, 0, MIN(e.seq) FROM ${from} JOIN json_each(t.body, '$.collected') j JOIN ev e ON e.seq = j.value JOIN json_each(e.body, '$.mentions') m WHERE e.gone IS NULL AND ${CTX_ONLY} GROUP BY t.id, w`;
// 老代码覆盖后 first 可能悬空 (读时才补), 迁移按 ev_topic 一次改对
const FIRST_REPAIR = `UPDATE topic_stat SET first = m.f FROM (SELECT topic, ${WHO("ev")} AS w, MIN(seq) AS f FROM ev WHERE topic IS NOT NULL AND gone IS NULL GROUP BY topic, w) m WHERE topic_stat.topic = m.topic AND topic_stat.src = 0 AND topic_stat.who = m.w AND topic_stat.first != m.f`;
// 每个列出的议题取最新一条活消息 (沿 ev_topic 倒着取 1 行): 覆盖会把消息挪到最新 seq, 用它补那个发送者的 last / name / type
const TIP = `SELECT j.value AS topic, e.ts, ${WHO("e")} AS who, ${NAME("e")} AS name, ${TYPE("e")} AS type FROM json_each(?) j JOIN ev e ON e.seq = (SELECT seq FROM ev WHERE topic = j.value AND gone IS NULL ORDER BY seq DESC LIMIT 1)`;
const IDS = "topic IN (SELECT value FROM json_each(?))";
// 发进议题的条数攒着写 (#1616): 汇总行 (src 0) 只算到水位 W (议题里 seq <= W 的活消息), 之后的 "待并" 不写库, 读时沿 ev_topic 现算并上;
// 攒满 FLUSH_N 条按发送者合成一句写, 水位推到最后一条。水位存在 src 9 一行 (n = W); 没有这行的议题 (老数据) 全部已算, 第一次攒时记 W = 新消息 seq - 1
const SRC_MARK = 9;
const FLUSH_N = 16;
const MARK_PUT = `INSERT INTO topic_stat VALUES (?, ${SRC_MARK}, '', NULL, NULL, ?, 0, 0) ON CONFLICT (topic, src, who) DO UPDATE SET n = excluded.n`;
const STAT_FOLD = "INSERT INTO topic_stat VALUES (?, 0, ?, ?, ?, ?, ?, ?) ON CONFLICT (topic, src, who) DO UPDATE SET n = n + excluded.n, last = MAX(last, excluded.last), first = MIN(first, excluded.first), name = excluded.name, type = excluded.type";
const PENDING = `SELECT seq, ts, ${WHO("ev")} AS who, ${NAME("ev")} AS name, ${TYPE("ev")} AS type FROM ev WHERE topic = ? AND seq > ? AND gone IS NULL ORDER BY seq`;
type Pend = { seq: number; ts: number; who: string; name: string | null; type: string | null };
// 读缓存 (#1524): Hub 内存, 不落库; 按议题记汇总行 (含 src 2) 与最新一条, 写路径按议题作废; 太多时整个丢掉重来
const CACHE_TOPICS_MAX = 2_000;
type Cached = { rows: StatRow[]; tip?: TipRow };

const ctxOf = (ments: readonly string[] | null | undefined): string[] => [...new Set((ments ?? []).filter((m) => typeof m === "string" && m.startsWith(CTX_MENTION_PREFIX)))];
const parseMents = (raw: string | null): string[] => {
  try {
    const v: unknown = raw ? JSON.parse(raw) : null;
    return Array.isArray(v) ? ctxOf(v as string[]) : [];
  } catch {
    return [];
  }
};

/** 上线前建的库还挂着旧 ev 触发器, Hub 启动迁移删一次 (#1435)。 */
export function dropStatTriggers(sql: SqlStorage): void {
  for (const t of ["topic_stat_add", "topic_stat_drop", "topic_stat_edit"]) sql.exec(`DROP TRIGGER IF EXISTS ${t}`);
}

/** 议题表 (#1751): Hub 的 init 里第一次建表, 补列, 建汇总表并回填一次; 请求里的 db() 照旧调, 跑过的由 SchemaVer 跳过。 */
export function topicSchema(sql: SqlStorage): void {
  if (!hasTable(sql, "topic")) {
    sql.exec("CREATE TABLE IF NOT EXISTS topic (id INTEGER PRIMARY KEY, room TEXT NOT NULL, status TEXT NOT NULL, body TEXT NOT NULL, edits TEXT, card TEXT)");
    sql.exec("CREATE INDEX IF NOT EXISTS topic_room ON topic (room, status)");
  } else ensureColumns(sql, "topic", [["edits", "TEXT"], ["card", "TEXT"]]);
  sql.exec(LOG_DDL);
  if (!hasTable(sql, "topic_stat")) for (const q of [STAT_DDL, OWN_FILL, COLLECT("topic t"), MENTION_FILL, MENTION_COLLECT("topic t")]) sql.exec(q);
}

/** 已有汇总表的库补一次 (#1450): src 2 的被 @ 记录与悬空的 first; 表还没建的等第一次列议题时整体回填。 */
export function migrateStatV2(sql: SqlStorage): void {
  if (!hasTable(sql, "topic_stat") || !hasTable(sql, "topic")) return;
  sql.exec(MENTION_FILL);
  sql.exec(MENTION_COLLECT("topic t"));
  sql.exec(FIRST_REPAIR);
}

export class TopicStore {
  private ready = false;
  private statReady = false;
  // 老库才有的逐条改卡记录表与归档段表, db() 里判一次
  private legacy = false;
  private parts = false;
  // 读缓存 (#1524): Web 打开会话就列一次议题, 大多数议题没动也整段重读; 群级议题表与按议题的汇总分开作废
  private readonly lists = new Map<string, { room: string; v: Topic[] | number }>();
  private readonly per = new Map<number, Cached>();
  // 水位 (#1616): 议题 -> W, null 是没有水位行 (全部已算); 待并的行只在内存, 没装着的读时从 ev 装
  private readonly marks = new Map<number, number | null>();
  private readonly pend = new Map<number, Pend[]>();
  // 跨冷唤醒 (#23965): 议题 -> 群 (存边缘按群分), 本实例接过边缘的群, 接上前作废的, 排着回存的群
  private edge: TopicEdgeIO<Cached> | null = null;
  private eq: EdgeQueue | null = null;
  private readonly roomOf = new Map<number, string>();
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
    const edge = this.edge;
    const eq = this.eq;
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
    const edge = this.edge;
    const eq = this.eq;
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
    this.legacy = hasTable(this.sql, "topic_edit");
    this.parts = hasTable(this.sql, "topic_log");
    this.ready = true;
    return this.sql;
  }

  // 汇总表由 topicSchema 在 init 里建好并回填 (#1751); 这里只兜底表被删了的情况
  private stat(): SqlStorage {
    const db = this.db();
    if (!this.statReady && !hasTable(db, "topic_stat")) topicSchema(db);
    this.statReady = true;
    return db;
  }

  /** 议题的汇总或最新一条可能变了 (#1524): null 是不知道哪些议题, 全部作废。 */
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

  /** 汇总表建了没有 (#1435): 没建时入库不记, 第一次列议题时回填。 */
  statOn(): boolean {
    if (!this.statReady && hasTable(this.sql, "topic_stat")) this.statReady = true;
    return this.statReady;
  }

  /** 入库一条 (#1435): o 是删掉的旧行, n 是新行; 同议题同发送者的覆盖不加减 (删到首条时补 first), 否则旧的减一条, 新的加一条; 再记被 @ 的外接令牌 (#1450)。 */
  statMove(o: StatOld | undefined, n: Envelope): void {
    this.forget(o?.topic ?? undefined);
    this.forget(n.topic ?? undefined);
    if (!this.statOn()) return;
    const was = o && o.topic != null && o.gone == null && o.who != null ? { ...o, topic: o.topic, who: o.who } : null;
    const who = n.by ?? n.source?.id ?? null;
    const live = n.topic != null && (n.deleted?.at ?? null) === null && who != null;
    // 新消息先进待并 (不写库); 旧行在水位内 (已算进汇总) 才减, 在水位外从待并里拿掉
    if (live && this.markOf(n.topic!) === null) this.setMark(n.topic!, n.seq - 1);
    if (was) {
      const w = this.markOf(was.topic);
      if (w === null || was.seq <= w) this.statDrop(was.topic, was.who, was.seq, was.ts);
      else this.unpend(was.topic, was.seq);
    }
    if (live) this.addPend(n.topic!, { seq: n.seq, ts: n.ts, who: who!, name: n.source?.name ?? null, type: n.source?.type ?? null });
    const now = live ? ctxOf(n.mentions) : [];
    if (live) for (const m of now) this.sql.exec(MENTION_ADD, n.topic!, m, n.seq);
    if (!o || o.gone != null) return;
    const old = parseMents(o.ments);
    const stay = n.deleted?.at != null || n.topic !== o.topic ? [] : ctxOf(n.mentions);
    // 旧行带的 @ 新行没了 (撤回, 换走, 改掉): 议题里再没活消息 @ 它就删; 群流消息则重判收了它的议题 (少见, 扫一次议题表)
    for (const m of old.filter((x) => !stay.includes(x))) {
      const q = JSON.stringify(m);
      if (o.topic != null) this.sql.exec(MENTION_DROP("?"), m, o.topic, q, q);
      else (this.sql.exec(MENTION_DROP(COLLECTED_BY), m, o.seq, q, q), this.forget(null));
    }
  }

  /** 原地改正文的进行中卡 (#1450): 新带上的 @ 记一笔, 已有时不写。 */
  mentionAdd(topic: number, ev: Envelope, seq: number): void {
    this.forget(topic); // 原地改了 ts 与正文, 最新一条跟着变
    if (!this.statOn() || ev.deleted) return;
    for (const m of ctxOf(ev.mentions)) this.sql.exec(MENTION_ADD, topic, m, seq);
  }

  // 水位: 内存有就用, 没有读一行 (主键); 没有水位行记 null
  private markOf(topic: number): number | null {
    if (!this.marks.has(topic)) this.marks.set(topic, this.sql.exec<{ n: number }>(`SELECT n FROM topic_stat WHERE topic = ? AND src = ${SRC_MARK} AND who = ''`, topic).toArray()[0]?.n ?? null);
    return this.marks.get(topic)!;
  }

  private setMark(topic: number, w: number): void {
    this.sql.exec(MARK_PUT, topic, w);
    this.marks.set(topic, w);
  }

  // 待并的行: 内存没装着就沿 ev_topic 读水位之后的活消息 (最多 FLUSH_N - 1 行)
  private pendOf(topic: number, w: number): Pend[] {
    let p = this.pend.get(topic);
    if (!p) {
      p = this.sql.exec<Pend>(PENDING, topic, w).toArray().filter((r) => r.who != null).map((r) => ({ ...r }));
      this.pend.set(topic, p);
    }
    return p;
  }

  private unpend(topic: number, seq: number): void {
    const p = this.pend.get(topic);
    if (p) this.pend.set(topic, p.filter((r) => r.seq !== seq));
  }

  // 一条新消息进议题: 记进待并 (装着时 ev 里已有这行, 不重复记); 攒满按发送者合成一句写, 水位推到最后一条
  private addPend(topic: number, r: Pend): void {
    const p = this.pendOf(topic, this.markOf(topic)!);
    if (!p.some((x) => x.seq === r.seq)) p.push(r);
    if (p.length >= FLUSH_N) this.flush(topic, p);
  }

  private flush(topic: number, p: Pend[]): void {
    const by = new Map<string, Pend[]>();
    for (const r of p) by.set(r.who, [...(by.get(r.who) ?? []), r]);
    for (const [who, rs] of by) {
      const top = rs.reduce((a, r) => (r.seq > a.seq ? r : a));
      this.sql.exec(STAT_FOLD, topic, who, top.name, top.type, rs.length, Math.max(...rs.map((r) => r.ts)), Math.min(...rs.map((r) => r.seq)));
    }
    this.setMark(topic, Math.max(...p.map((r) => r.seq)));
    this.pend.set(topic, []);
  }

  /** 汇总行并上待并的 (读时现算, #1616): 同一发送者条数加上, last / first 取大小, 名字类型取最新一条。 */
  private withPend(topic: number, rows: StatRow[]): StatRow[] {
    const mark = rows.find((r) => r.src === SRC_MARK);
    if (!mark) return rows;
    this.marks.set(topic, mark.n);
    const out = rows.filter((r) => r.src !== SRC_MARK).map((r) => ({ ...r }));
    for (const r of this.pendOf(topic, mark.n)) {
      const cur = out.find((x) => x.src === 0 && x.who === r.who);
      if (!cur) out.push({ topic, src: 0, who: r.who, name: r.name, type: r.type, n: 1, last: r.ts, first: r.seq });
      else Object.assign(cur, { n: cur.n + 1, last: Math.max(cur.last, r.ts), first: Math.min(cur.first, r.seq), name: r.name, type: r.type });
    }
    return out;
  }

  // 议题里这个发送者的一条没了 (撤回, 换走): 条数 -1, 删到首条或末条沿 ev_topic 补上相邻的
  private statDrop(topic: number, who: string, seq: number, ts: number): void {
    const db = this.sql;
    db.exec(`UPDATE topic_stat SET n = n - 1 WHERE ${OWN}`, topic, who);
    db.exec(`DELETE FROM topic_stat WHERE ${OWN} AND n <= 0`, topic, who);
    db.exec(FIRST_NEXT, topic, seq, who, topic, who, seq);
    db.exec(`UPDATE topic_stat SET last = ${NEXT_OF("DESC", "ts")} WHERE ${OWN} AND last <= ?`, topic, who, topic, who, ts);
  }

  /** 列出的议题的汇总行 (#1450): 发进来的按发送者 (topic 为议题), 收进来的按发送者 (topic 为空); 语句数不随议题数与消息数变。mention 给了 (外接令牌读) 标 mine。 */
  stats(ids: number[], mention?: string, room?: string): { id: number; row: TopicStatRow }[] {
    if (!ids.length) return [];
    if (!this.statReady) this.per.clear();
    const db = this.stat();
    // 只查缓存里没有的议题 (#1524): 一次取全部 src (被 @ 的也在, mine 在内存里判), 再取每个议题最新一条
    const miss = ids.filter((id) => !this.per.has(id));
    if (miss.length) {
      if (this.per.size + miss.length > CACHE_TOPICS_MAX) this.per.clear();
      const list = JSON.stringify(miss);
      const got = new Map<number, Cached>(miss.map((id) => [id, { rows: [] }]));
      for (const r of db.exec<StatRow>(`SELECT topic, src, who, name, type, n, last, first FROM topic_stat WHERE ${IDS}`, list).toArray()) got.get(r.topic)?.rows.push(r);
      for (const t of db.exec<TipRow>(TIP, list).toArray()) {
        const c = got.get(t.topic);
        if (c) c.tip = t;
      }
      for (const [id, c] of got) this.per.set(id, { ...c, rows: this.withPend(id, c.rows) });
      if (room !== undefined) (miss.forEach((id) => this.roomOf.set(id, room)), this.save(room));
    }
    const out: { id: number; row: TopicStatRow }[] = [];
    for (const id of ids) {
      const c = this.per.get(id)!;
      const mine = mention === undefined ? null : c.rows.some((r) => r.src === SRC_MENTION && r.who === mention) ? 1 : 0;
      for (const { topic, src, ...r } of c.rows) {
        if (src >= SRC_MENTION) continue;
        const h = src ? undefined : c.tip;
        const fixed = h && h.who === r.who ? { ...r, last: Math.max(r.last, h.ts), name: h.name, type: h.type } : { ...r };
        out.push({ id: topic, row: { ...fixed, topic: src ? null : topic, mine } });
      }
    }
    return out;
  }

  /** 新开的议题: 收进来的消息的发送者与被 @ 的外接令牌记一次。 */
  collect(id: number): void {
    const one = "(SELECT id, body FROM topic WHERE id = ?) t";
    this.forget(id);
    this.stat().exec(COLLECT(one), id);
    this.sql.exec(MENTION_COLLECT(one), id);
  }

  get(id: number): Topic | null {
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    const r = this.db().exec<TopicRow>("SELECT body FROM topic WHERE id = ?", id).toArray()[0];
    return r ? (JSON.parse(r.body) as Topic) : null;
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

  /** 本群不在 statuses 里的议题有几个 (列表底部 "已结 N 个")。 */
  countOther(room: string, statuses: readonly TopicStatus[]): number {
    return this.cachedList(room, `c\u0000${room}\u0000${statuses.join(",")}`, () => this.db().exec<{ n: number }>(`SELECT COUNT(*) AS n FROM topic WHERE room = ? AND status NOT IN (${statuses.map(() => "?").join(", ")})`, room, ...statuses).one().n);
  }

  /** 存议题; count, last, 参与者与 mine 是读时现算的, 存的 last 只记改卡时间。 */
  put(t: Topic): void {
    this.patchRoom(t, null);
    this.db().exec("INSERT INTO topic (id, room, status, body) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET status = excluded.status, body = excluded.body", t.id, t.room, t.status, bodyOf(t));
  }

  /** 删群或清空 (#830): 本群在 before 之前开的议题 (id 是议题卡的根 seq) 与它们的改卡记录; 返回删掉的议题数。 */
  dropRoom(room: string, before = Number.MAX_SAFE_INTEGER): number {
    const db = this.db();
    this.forgetRoom(room);
    this.forget(null);
    const of = "topic IN (SELECT id FROM topic WHERE room = ? AND id < ?)";
    if (this.legacy) db.exec(`DELETE FROM topic_edit WHERE ${of}`, room, before);
    if (this.parts) db.exec(`DELETE FROM topic_log WHERE ${of}`, room, before);
    // 发进来的 (src 0) 原来靠 ev 删除触发器减, #1435 去了触发器, 连议题一起删
    if (this.statOn()) db.exec(`DELETE FROM topic_stat WHERE ${of}`, room, before);
    this.marks.clear(), this.pend.clear();
    return db.exec("DELETE FROM topic WHERE room = ? AND id < ?", room, before).rowsWritten;
  }

  private logOf(topic: number): EditLog | null {
    const raw = this.db().exec<LogRow>("SELECT edits FROM topic WHERE id = ?", topic).toArray()[0]?.edits;
    return raw ? (JSON.parse(raw) as EditLog) : null;
  }

  /** 群流里议题卡的当前内容 (#1622): 改卡后读时盖在卡上; 没改过或结了 (卡换了新 seq) 为 null。 */
  cardOf(topic: number): CardOver | null {
    const raw = this.db().exec<{ card: string | null }>("SELECT card FROM topic WHERE id = ?", topic).toArray()[0]?.card;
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
    if (t.status === was) db.exec("UPDATE topic SET body = ?, edits = ?, card = ? WHERE id = ?", bodyOf(t), s, c, t.id);
    else db.exec("UPDATE topic SET status = ?, body = ?, edits = ?, card = ? WHERE id = ?", t.status, bodyOf(t), s, c, t.id);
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
