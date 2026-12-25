import type { Topic, TopicEdit, TopicStatus } from "@hx-aioa/protocol";
import { hasTable } from "../schema";
import type { TopicStatRow } from "../store";

// 议题与改卡记录 (#830), 与群资料同一个 DO SQLite; 表在第一次用到议题时才建, 唤醒不多读
type TopicRow = { body: string };
type EditRow = { id: number; body: string };
type StatRow = Omit<TopicStatRow, "topic" | "mine"> & { topic: number; src: number };

// 议题汇总写时累计 (#1418): 列表原来每次把议题里全部消息与收进来的消息整段读一遍; 改成 ev 触发器按 (议题, 发送者) 累计,
// 只认 topic 列非空的行, 群流与邮件入库不触发。src 0 发进议题的, 1 开议题时收进来的 (收进来的集合开议题后不变, 开时算一次)
const WHO = (r: string) => `COALESCE(json_extract(${r}.body, '$.by'), json_extract(${r}.body, '$.source.id'))`;
const NAME = (r: string) => `json_extract(${r}.body, '$.source.name')`;
const TYPE = (r: string) => `json_extract(${r}.body, '$.source.type')`;
const OWN_OLD = `topic = OLD.topic AND src = 0 AND who = ${WHO("OLD")}`;
// 删到该发送者的首条或末条时, 沿 ev_topic (topic, seq) 找相邻的一条补上, 不整段重扫
const NEXT_OF = (dir: "ASC" | "DESC", col: string) =>
  `(SELECT e.${col} FROM ev e WHERE e.topic = OLD.topic${dir === "ASC" ? " AND e.seq > OLD.seq" : ""} AND e.gone IS NULL AND ${WHO("e")} = ${WHO("OLD")} ORDER BY e.seq ${dir} LIMIT 1)`;
const STAT_DDL = [
  "CREATE TABLE IF NOT EXISTS topic_stat (topic INTEGER NOT NULL, src INTEGER NOT NULL, who TEXT NOT NULL, name TEXT, type TEXT, n INTEGER NOT NULL, last INTEGER NOT NULL, first INTEGER NOT NULL, PRIMARY KEY (topic, src, who)) WITHOUT ROWID",
  `CREATE TRIGGER IF NOT EXISTS topic_stat_add AFTER INSERT ON ev WHEN NEW.topic IS NOT NULL AND NEW.gone IS NULL BEGIN
    INSERT INTO topic_stat VALUES (NEW.topic, 0, ${WHO("NEW")}, ${NAME("NEW")}, ${TYPE("NEW")}, 1, NEW.ts, NEW.seq)
      ON CONFLICT (topic, src, who) DO UPDATE SET n = n + 1, last = MAX(last, excluded.last), first = MIN(first, excluded.first), name = excluded.name, type = excluded.type;
  END`,
  `CREATE TRIGGER IF NOT EXISTS topic_stat_drop AFTER DELETE ON ev WHEN OLD.topic IS NOT NULL AND OLD.gone IS NULL BEGIN
    UPDATE topic_stat SET n = n - 1 WHERE ${OWN_OLD};
    DELETE FROM topic_stat WHERE ${OWN_OLD} AND n <= 0;
    UPDATE topic_stat SET first = ${NEXT_OF("ASC", "seq")} WHERE ${OWN_OLD} AND first = OLD.seq;
    UPDATE topic_stat SET last = ${NEXT_OF("DESC", "ts")} WHERE ${OWN_OLD} AND last <= OLD.ts;
  END`,
  `CREATE TRIGGER IF NOT EXISTS topic_stat_edit AFTER UPDATE OF ts, body ON ev WHEN NEW.topic IS NOT NULL AND NEW.gone IS NULL AND OLD.topic IS NEW.topic BEGIN
    UPDATE topic_stat SET last = MAX(last, NEW.ts), name = ${NAME("NEW")}, type = ${TYPE("NEW")} WHERE topic = NEW.topic AND src = 0 AND who = ${WHO("NEW")};
  END`,
];
const OWN_FILL = `INSERT OR IGNORE INTO topic_stat SELECT topic, 0, ${WHO("ev")} AS w, ${NAME("ev")}, ${TYPE("ev")}, COUNT(*), MAX(ts), MIN(seq) FROM ev WHERE topic IS NOT NULL AND gone IS NULL GROUP BY topic, w`;
const COLLECT = (from: string) =>
  `INSERT OR IGNORE INTO topic_stat SELECT t.id, 1, ${WHO("e")} AS w, ${NAME("e")}, ${TYPE("e")}, 0, 0, MIN(e.seq) FROM ${from} JOIN json_each(t.body, '$.collected') j JOIN ev e ON e.seq = j.value WHERE e.gone IS NULL GROUP BY t.id, w`;

export class TopicStore {
  private ready = false;
  private statReady = false;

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

  // 汇总表与触发器第一次列议题时才建, 并回填一次; 不在唤醒路径上
  private stat(): SqlStorage {
    const db = this.db();
    if (this.statReady) return db;
    if (!hasTable(db, "topic_stat")) {
      for (const q of STAT_DDL) db.exec(q);
      db.exec(OWN_FILL);
      db.exec(COLLECT("topic t"));
    }
    this.statReady = true;
    return db;
  }

  /** 列出的议题的汇总行: 发进来的按发送者 (topic 为议题), 收进来的按发送者 (topic 为空, first 是其中最早的 seq), 同 EventStore.topicStats 不带 mention 的结果。 */
  stats(ids: number[]): { id: number; row: TopicStatRow }[] {
    if (!ids.length) return [];
    return this.stat()
      .exec<StatRow>("SELECT topic, src, who, name, type, n, last, first FROM topic_stat WHERE topic IN (SELECT value FROM json_each(?))", JSON.stringify(ids))
      .toArray()
      .map(({ topic, src, ...r }) => ({ id: topic, row: { ...r, topic: src ? null : topic, mine: null } }));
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
    if (this.statReady || hasTable(db, "topic_stat")) db.exec("DELETE FROM topic_stat WHERE src = 1 AND topic IN (SELECT id FROM topic WHERE room = ? AND id < ?)", room, before);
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
