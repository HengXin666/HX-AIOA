/** 分批清理 (#1470): 一次最多删 limit 行, 返回删掉的行数; 删不完的留给下一轮。 */
export function pruneBatch(sql: SqlStorage, table: string, where: string, args: unknown[], limit: number): number {
  if (limit <= 0) return 0;
  return sql.exec(`DELETE FROM ${table} WHERE rowid IN (SELECT rowid FROM ${table} WHERE ${where} LIMIT ?)`, ...args, limit).rowsWritten;
}
