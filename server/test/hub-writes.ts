const READ = /^\s*(select|pragma|with|explain)/i;
// node:sqlite 的 changes 对建表这类语句给的是上一条 DML 的旧值, 只按 DML 累加
const DML = /^\s*(insert|update|delete|replace)/i;

/** 数 Hub 的写 (#1442): 每条非读语句记下来, rowsWritten 累加; 派生态路径两项都要是 0。 */
export function metered(inner: SqlStorage) {
  const log = { writes: [] as string[], rows: 0 };
  const sql = {
    exec(query: string, ...binds: unknown[]) {
      const cur = inner.exec(query, ...binds);
      if (!READ.test(query)) log.writes.push(query);
      if (DML.test(query)) log.rows += cur.rowsWritten;
      return cur;
    },
  } as unknown as SqlStorage;
  return { sql, log, reset: () => ((log.writes = []), (log.rows = 0)) };
}
