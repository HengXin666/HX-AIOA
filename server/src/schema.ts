// 判表, 判列, 老表补列只在这里 (#1194): 全服务端一种 pragma_table_info(?) 语句, SchemaVer (#1174) 按语句缓存, 唤醒不再逐表读库。
export { stable } from "./schema-ver";

const COLS_OF = "SELECT name FROM pragma_table_info(?)";

/** 表 t 的列名; 表不存在时为空。 */
export function columnsOf(sql: SqlStorage, t: string): Set<string> {
  return new Set(sql.exec<{ name: string }>(COLS_OF, t).toArray().map((c) => c.name));
}

/** 表在不在 (不扫 sqlite_master, #169)。 */
export function hasTable(sql: SqlStorage, t: string): boolean {
  return columnsOf(sql, t).size > 0;
}

/** 老表补列: defs 是 [列名, 类型与默认值], 缺的依次 ALTER; 返回这次补上的列名, 调用方按它回填旧行。 */
export function ensureColumns(sql: SqlStorage, t: string, defs: readonly (readonly [string, string])[]): Set<string> {
  const have = columnsOf(sql, t);
  const added = new Set<string>();
  for (const [name, type] of defs) {
    if (have.has(name)) continue;
    sql.exec(`ALTER TABLE ${t} ADD COLUMN ${name} ${type}`);
    added.add(name);
  }
  return added;
}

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

/** 绕过各 Store 直接改表的迁移调: 整份快照全部作废 (表还没建时不报错)。 */
export function dropSnaps(sql: SqlStorage): void {
  try {
    sql.exec("DELETE FROM cold_snap");
  } catch {
    // 还没建 cold_snap: 没有快照可作废
  }
}
