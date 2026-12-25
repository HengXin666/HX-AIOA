import type { Envelope, Topic, TopicEdit, TopicStatus } from "@hx-aioa/protocol";
import { hasTable } from "../schema";
import type { TopicStatRow } from "../store";

// 议题与改卡记录 (#830), 与群资料同一个 DO SQLite; 表在第一次用到议题时才建, 唤醒不多读
type TopicRow = { body: string };
type EditRow = { id: number; body: string };
type StatRow = Omit<TopicStatRow, "topic" | "mine"> & { topic: number; src: number };
/** EventStore.put 覆盖时删掉的旧行 (#1435)。 */
export type StatOld = { seq: number; ts: number; topic: number | null; gone: number | null; who: string | null };

// 议题汇总写时累计 (#1418): 列表原来每次把议题里全部消息与收进来的消息整段读一遍; 改成按 (议题, 发送者) 累计,
// 只认 topic 列非空的行, 群流与邮件入库不算。src 0 发进议题的, 1 开议题时收进来的 (收进来的集合开议题后不变, 开时算一次)
// #1435: 不再挂 ev 触发器 (覆盖更新 = 删 + 插, 一张回合卡开张, 首段, 落定, 回执各删插一次, 每次写 2 到 4 行); 由 EventStore.put 调 statAdd / statDrop,
// 只在新消息, 撤回, 换议题或换发送者时写; 同议题同发送者的覆盖与原地改正文不写, 只作废内存里那一项, 读时沿 ev_topic 补 first / last / name / type
const WHO = (r: string) => `COALESCE(json_extract(${r}.body, '$.by'), json_extract(${r}.body, '$.source.id'))`;
const NAME = (r: string) => `json_extract(${r}.body, '$.source.name')`;
const TYPE = (r: string) => `json_extract(${r}.body, '$.source.type')`;
const OWN = "topic = ? AND src = 0 AND who = ?";
// 删到该发送者的首条或末条时, 沿 ev_topic (topic, seq) 找相邻的一条补上, 不整段重扫
const NEXT_OF = (dir: "ASC" | "DESC", col: string) =>
  `(SELECT e.${col} FROM ev e WHERE e.topic = ?${dir === "ASC" ? " AND e.seq > ?" : ""} AND e.gone IS NULL AND ${WHO("e")} = ? ORDER BY e.seq ${dir} LIMIT 1)`;
const STAT_DDL = "CREATE TABLE IF NOT EXISTS topic_stat (topic INTEGER NOT NULL, src INTEGER NOT NULL, who TEXT NOT NULL, name TEXT, type TEXT, n INTEGER NOT NULL, last INTEGER NOT NULL, first INTEGER NOT NULL, PRIMARY KEY (topic, src, who)) WITHOUT ROWID";
const STAT_ADD = "INSERT INTO topic_stat VALUES (?, 0, ?, ?, ?, 1, ?, ?) ON CONFLICT (topic, src, who) DO UPDATE SET n = n + 1, last = MAX(last, excluded.last), first = MIN(first, excluded.first), name = excluded.name, type = excluded.type";
/** 上线前建的库还挂着旧 ev 触发器, Hub 启动迁移删一次 (#1435)。 */
export function dropStatTriggers(sql: SqlStorage): void {
  for (const t of ["topic_stat_add", "topic_stat_drop", "topic_stat_edit"]) sql.exec(`DROP TRIGGER IF EXISTS ${t}`);
}
// 内存里核对过的 (议题, 发送者) 最多留这么多项, 超了整个清掉重攒
const SEEN_CAP = 5000;
type Seen = { last: number; name: string | null; type: string | null; first: number };
const OWN_FILL = `INSERT OR IGNORE INTO topic_stat SELECT topic, 0, ${WHO("ev")} AS w, ${NAME("ev")}, ${TYPE("ev")}, COUNT(*), MAX(ts), MIN(seq) FROM ev WHERE topic IS NOT NULL AND gone IS NULL GROUP BY topic, w`;
const COLLECT = (from: string) =>
  `INSERT OR IGNORE INTO topic_stat SELECT t.id, 1, ${WHO("e")} AS w, ${NAME("e")}, ${TYPE("e")}, 0, 0, MIN(e.seq) FROM ${from} JOIN json_each(t.body, '$.collected') j JOIN ev e ON e.seq = j.value WHERE e.gone IS NULL GROUP BY t.id, w`;

export class TopicStore {
  private ready = false;
  private statReady = false;
  // 核对过的发送者汇总 (#1435), 键 `${议题}\n${发送者}`
  private readonly seen = new Map<string, Seen>();

  constructor(private readonly sql: SqlStorage) {}

  private db(): SqlStorage {
    if (this.ready) return this.sql;
    if (!hasTable(this.sql, "topic")) {
      this.sql.exec("CREATE TABLE IF NOT EXISTS topic (id INTEGER PRIMARY KEY, room TEXT NOT NULL, status TEXT NOT NULL, body TEXT NOT NULL)");
      this.sql.exec("CREATE INDEX IF NOT EXISTS topic_room ON topic (room, status)");
      this.sql.exec("CREATE TABLE IF NOT EXISTS topic_edit (id INTEGER PRIMARY KEY AUTOINCREMENT, topic INTEGER NOT NULL, body TEXT NOT NULL)");
      this.sql.exec("CREATE INDEX IF NOT EXISTS topic_edit_topic ON topic_edit (topic, id)");
    }
    this.ready = true;
    return this.sql;
  }

  // 汇总表第一次列议题时才建, 并回填一次; 不在唤醒路径上
  private stat(): SqlStorage {
    const db = this.db();
    if (this.statReady) return db;
    if (!hasTable(db, "topic_stat")) {
      db.exec(STAT_DDL);
      db.exec(OWN_FILL);
      db.exec(COLLECT("topic t"));
      this.seen.clear();
    }
    this.statReady = true;
    return db;
  }

  /** 汇总表建了没有 (#1435): 没建时入库不记, 第一次列议题时回填。 */
  statOn(): boolean {
    if (!this.statReady && hasTable(this.sql, "topic_stat")) this.statReady = true;
    return this.statReady;
  }

  /** 入库一条 (#1435): o 是删掉的旧行, n 是新行; 都是活的且议题与发送者没变 (覆盖) 不写库, 否则旧的减一条, 新的加一条。 */
  statMove(o: StatOld | undefined, n: Envelope): void {
    if (!this.statOn()) return;
    const was = o && o.topic != null && o.gone == null && o.who != null ? { ...o, topic: o.topic, who: o.who } : null;
    const who = n.by ?? n.source?.id ?? null;
    const live = n.topic != null && (n.deleted?.at ?? null) === null && who != null;
    if (was && live && was.topic === n.topic && was.who === who) return this.statTouch(was.topic, was.who);
    if (was) this.statDrop(was.topic, was.who, was.seq, was.ts);
    if (live) this.statAdd(n.topic!, who, n.source?.name ?? null, n.source?.type ?? null, n.ts, n.seq);
  }

  // 一条新消息 (含撤回后恢复, 换进来的) 进议题: 这个发送者条数 +1
  private statAdd(topic: number, who: string, name: string | null, type: string | null, ts: number, seq: number): void {
    this.sql.exec(STAT_ADD, topic, who, name, type, ts, seq);
    const m = this.seen.get(`${topic}\n${who}`);
    if (m) Object.assign(m, { last: Math.max(m.last, ts), name, type });
  }

  // 议题里这个发送者的一条没了 (撤回, 换走): 条数 -1, 删到首条或末条沿 ev_topic 补上相邻的
  private statDrop(topic: number, who: string, seq: number, ts: number): void {
    const db = this.sql;
    db.exec(`UPDATE topic_stat SET n = n - 1 WHERE ${OWN}`, topic, who);
    db.exec(`DELETE FROM topic_stat WHERE ${OWN} AND n <= 0`, topic, who);
    db.exec(`UPDATE topic_stat SET first = ${NEXT_OF("ASC", "seq")} WHERE ${OWN} AND first = ?`, topic, seq, who, topic, who, seq);
    db.exec(`UPDATE topic_stat SET last = ${NEXT_OF("DESC", "ts")} WHERE ${OWN} AND last <= ?`, topic, who, topic, who, ts);
    this.statTouch(topic, who);
  }

  /** 同议题同发送者的覆盖或原地改正文: 条数不变不写库, 只作废内存里核对过的那项, 下次列时重核。 */
  statTouch(topic: number, who: string): void {
    this.seen.delete(`${topic}\n${who}`);
  }

  /** 列出的议题的汇总行: 发进来的按发送者 (topic 为议题), 收进来的按发送者 (topic 为空, first 是其中最早的 seq), 同 EventStore.topicStats 不带 mention 的结果。 */
  stats(ids: number[]): { id: number; row: TopicStatRow }[] {
    if (!ids.length) return [];
    return this.stat()
      .exec<StatRow>("SELECT topic, src, who, name, type, n, last, first FROM topic_stat WHERE topic IN (SELECT value FROM json_each(?))", JSON.stringify(ids))
      .toArray()
      .map(({ topic, src, ...r }) => ({ id: topic, row: { ...(src ? r : this.checked(topic, r)), topic: src ? null : topic, mine: null } }));
  }

  // 发进来的汇总行与 ev 核一次 (#1435): 覆盖换了 seq 后存的 first 可能悬空, last / name / type 不随覆盖写库;
  // 沿 ev_topic 取这个发送者 first 起的第一条与最新一条, first 变了写回 (1 行), 其余留内存; 核过的之后不再读 ev
  private checked(topic: number, r: Omit<StatRow, "topic" | "src">): Omit<StatRow, "topic" | "src"> {
    const key = `${topic}\n${r.who}`;
    let m = this.seen.get(key);
    if (!m) {
      const f = this.sql.exec<{ seq: number }>(`SELECT seq FROM ev WHERE topic = ? AND seq >= ? AND gone IS NULL AND ${WHO("ev")} = ? ORDER BY seq LIMIT 1`, topic, r.first, r.who).toArray()[0];
      const l = this.sql.exec<Omit<Seen, "first"> & { ts: number }>(`SELECT ts, ${NAME("ev")} AS name, ${TYPE("ev")} AS type FROM ev WHERE topic = ? AND gone IS NULL AND ${WHO("ev")} = ? ORDER BY seq DESC LIMIT 1`, topic, r.who).toArray()[0];
      if (f && f.seq !== r.first) this.sql.exec(`UPDATE topic_stat SET first = ? WHERE ${OWN}`, f.seq, topic, r.who);
      m = { first: f?.seq ?? r.first, last: l?.ts ?? r.last, name: l ? l.name : r.name, type: l ? l.type : r.type };
      if (this.seen.size >= SEEN_CAP) this.seen.clear();
      this.seen.set(key, m);
    }
    return { ...r, first: m.first, last: Math.max(r.last, m.last), name: m.name, type: m.type };
  }

  /** 新开的议题: 收进来的消息的发送者记一次。 */
  collect(id: number): void {
    this.stat().exec(`${COLLECT("(SELECT id, body FROM topic WHERE id = ?) t")}`, id);
  }

  get(id: number): Topic | null {
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    const r = this.db().exec<TopicRow>("SELECT body FROM topic WHERE id = ?", id).toArray()[0];
    return r ? (JSON.parse(r.body) as Topic) : null;
  }

  /** 本群的议题; statuses 给了只取这几种状态 (走 topic_room 索引)。 */
  list(room: string, statuses?: readonly TopicStatus[]): Topic[] {
    const rows = statuses
      ? this.db().exec<TopicRow>(`SELECT body FROM topic WHERE room = ? AND status IN (${statuses.map(() => "?").join(", ")})`, room, ...statuses)
      : this.db().exec<TopicRow>("SELECT body FROM topic WHERE room = ?", room);
    return rows.toArray().map((r) => JSON.parse(r.body) as Topic);
  }

  /** 本群不在 statuses 里的议题有几个 (列表底部 "已结 N 个")。 */
  countOther(room: string, statuses: readonly TopicStatus[]): number {
    return this.db().exec<{ n: number }>(`SELECT COUNT(*) AS n FROM topic WHERE room = ? AND status NOT IN (${statuses.map(() => "?").join(", ")})`, room, ...statuses).one().n;
  }

  /** 存议题; count, last, 参与者与 mine 是读时现算的, 存的 last 只记改卡时间。 */
  put(t: Topic): void {
    this.db().exec("INSERT INTO topic (id, room, status, body) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET status = excluded.status, body = excluded.body", t.id, t.room, t.status, JSON.stringify({ ...t, count: 0, people: undefined, peopleMore: undefined, mine: undefined }));
  }

  /** 删群或清空 (#830): 本群在 before 之前开的议题 (id 是议题卡的根 seq) 与它们的改卡记录; 返回删掉的议题数。 */
  dropRoom(room: string, before = Number.MAX_SAFE_INTEGER): number {
    const db = this.db();
    db.exec("DELETE FROM topic_edit WHERE topic IN (SELECT id FROM topic WHERE room = ? AND id < ?)", room, before);
    // 发进来的 (src 0) 原来靠 ev 删除触发器减, #1435 去了触发器, 连议题一起删
    if (this.statOn()) {
      db.exec("DELETE FROM topic_stat WHERE topic IN (SELECT id FROM topic WHERE room = ? AND id < ?)", room, before);
      this.seen.clear();
    }
    return db.exec("DELETE FROM topic WHERE room = ? AND id < ?", room, before).rowsWritten;
  }

  addEdits(edits: Omit<TopicEdit, "id">[]): TopicEdit[] {
    return edits.map((e) => {
      const id = this.db().exec<{ id: number }>("INSERT INTO topic_edit (topic, body) VALUES (?, ?) RETURNING id", e.topic, JSON.stringify(e)).one().id;
      return { ...e, id };
    });
  }

  edits(topic: number): TopicEdit[] {
    return this.db().exec<EditRow>("SELECT id, body FROM topic_edit WHERE topic = ? ORDER BY id", topic).toArray().map((r) => ({ ...(JSON.parse(r.body) as Omit<TopicEdit, "id">), id: r.id }));
  }

  edit(topic: number, id: number): TopicEdit | null {
    const r = this.db().exec<EditRow>("SELECT id, body FROM topic_edit WHERE id = ? AND topic = ?", id, topic).toArray()[0];
    return r ? { ...(JSON.parse(r.body) as Omit<TopicEdit, "id">), id: r.id } : null;
  }
}
