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
