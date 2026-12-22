import type { MsgPinUser } from "@hx-aioa/protocol";

type PinRow = { seq: number; by: string; name: string; at: number };
export type PinRecord = { seq: number; by: MsgPinUser; at: number };

// 群内消息置顶 (#1033): 每群每条一行, 主键以 grp 开头, 按群列走索引; 与群置顶偏好 (room_member.prefs.pinned) 无关
export class MsgPinStore {
  constructor(private readonly sql: SqlStorage) {
    sql.exec("CREATE TABLE IF NOT EXISTS msg_pin (grp TEXT NOT NULL, seq INTEGER NOT NULL, by TEXT NOT NULL, name TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (grp, seq)) WITHOUT ROWID");
  }

  /** 按置顶时间从新到旧。 */
  list(grp: string): PinRecord[] {
    return this.sql.exec<PinRow>("SELECT seq, by, name, at FROM msg_pin WHERE grp = ? ORDER BY at DESC, seq DESC", grp).toArray().map((r) => ({ seq: r.seq, by: { id: r.by, name: r.name }, at: r.at }));
  }

  count(grp: string): number {
    return this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM msg_pin WHERE grp = ?", grp).one().n;
  }

  /** 已置顶时不写, 回 false。 */
  add(grp: string, seq: number, by: MsgPinUser, at: number): boolean {
    return this.sql.exec("INSERT OR IGNORE INTO msg_pin (grp, seq, by, name, at) VALUES (?, ?, ?, ?, ?)", grp, seq, by.id, by.name, at).rowsWritten > 0;
  }

  /** 没置顶时回 false。 */
  remove(grp: string, seq: number): boolean {
    return this.sql.exec("DELETE FROM msg_pin WHERE grp = ? AND seq = ?", grp, seq).rowsWritten > 0;
  }

  dropChannel(grp: string): void {
    this.sql.exec("DELETE FROM msg_pin WHERE grp = ?", grp);
  }
}
