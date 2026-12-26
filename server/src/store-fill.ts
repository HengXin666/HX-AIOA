// 降级期落在 CF 的 ev 行 (#1649): 整行原样带去别的后端回灌 (seq, rev, 索引列都不变), 回灌成功再从 CF 删掉
export const FILL_COLS = ["seq", "id", "ts", "kind", "dedupe", "body", "grp", "gone", "cid", "topic", "rev"] as const;
export type FillRow = { seq: number; id: string; ts: number; kind: string; dedupe: string | null; body: string; grp: string | null; gone: number | null; cid: string | null; topic: number | null; rev: number | null };

/** seq 不小于 from 的行, 按 seq 升序一页。 */
export function oweRows(sql: SqlStorage, from: number, limit: number): FillRow[] {
  return sql.exec<FillRow>(`SELECT ${FILL_COLS.join(", ")} FROM ev WHERE seq >= ? ORDER BY seq LIMIT ?`, from, limit).toArray();
}

export function dropRows(sql: SqlStorage, seqs: readonly number[]): number {
  return seqs.length ? sql.exec(`DELETE FROM ev WHERE seq IN (${seqs.map(() => "?").join(", ")})`, ...seqs).rowsWritten : 0;
}
