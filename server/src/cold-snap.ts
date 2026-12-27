// 小表整份快照 (#1995): 群资料, 群位置这类几十行的表, 冷唤醒读 cold_snap 里的 1 行代替整表读; 写表的 Store 写后就地更新 (群资料) 或作废 (群位置)
export const SNAP_TABLE = "CREATE TABLE IF NOT EXISTS cold_snap (k TEXT PRIMARY KEY, body TEXT NOT NULL) WITHOUT ROWID";

export function snapGet<T>(sql: SqlStorage, k: string, ok: (v: unknown) => v is T): T | null {
  const row = sql.exec<{ body: string }>("SELECT body FROM cold_snap WHERE k = ?", k).toArray()[0];
  if (!row) return null;
  try {
    const v = JSON.parse(row.body) as unknown;
    return ok(v) ? v : null; // 坏了当没有, 下次整表读重算
  } catch {
    return null;
  }
}

export function snapPut(sql: SqlStorage, k: string, v: unknown): void {
  sql.exec("INSERT INTO cold_snap (k, body) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET body = excluded.body", k, JSON.stringify(v));
}

export function snapDrop(sql: SqlStorage, k: string): void {
  sql.exec("DELETE FROM cold_snap WHERE k = ?", k);
}
