import type { Topic, TopicEdit, TopicStatus } from "@hx-aioa/protocol";

// 议题与改卡记录 (#830), 与群资料同一个 DO SQLite; 表在第一次用到议题时才建, 唤醒不多读
type TopicRow = { body: string };
type EditRow = { id: number; body: string };

export class TopicStore {
  private ready = false;

  constructor(private readonly sql: SqlStorage) {}

  private db(): SqlStorage {
    if (this.ready) return this.sql;
    if (!this.sql.exec("SELECT 1 FROM pragma_table_info('topic') LIMIT 1").toArray().length) {
      this.sql.exec("CREATE TABLE IF NOT EXISTS topic (id INTEGER PRIMARY KEY, room TEXT NOT NULL, status TEXT NOT NULL, body TEXT NOT NULL)");
      this.sql.exec("CREATE INDEX IF NOT EXISTS topic_room ON topic (room, status)");
      this.sql.exec("CREATE TABLE IF NOT EXISTS topic_edit (id INTEGER PRIMARY KEY AUTOINCREMENT, topic INTEGER NOT NULL, body TEXT NOT NULL)");
      this.sql.exec("CREATE INDEX IF NOT EXISTS topic_edit_topic ON topic_edit (topic, id)");
    }
    this.ready = true;
    return this.sql;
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
