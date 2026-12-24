// 测试用 (#1350): 原地包住一个 SqlStorage 的 exec, 按表数写了多少行 (INSERT / UPDATE / DELETE / REPLACE; 带 RETURNING 的按返回行数), 不含索引与序号表
const WRITE = /^\s*(?:insert(?:\s+or\s+\w+)?\s+into|replace\s+into|update|delete\s+from)\s+(\w+)/i;

export type WriteMeter = { by: Record<string, number>; total(): number; reset(): void };

export function meterWrites(sql: SqlStorage): WriteMeter {
  const by: Record<string, number> = {};
  const raw = sql.exec.bind(sql);
  Object.assign(sql, {
    exec: (q: string, ...b: unknown[]) => {
      const r = raw(q, ...b);
      const m = WRITE.exec(q);
      if (m) by[m[1]!] = (by[m[1]!] ?? 0) + (/\breturning\b/i.test(q) ? r.toArray().length : r.rowsWritten);
      return r;
    },
  });
  return {
    by,
    total: () => Object.values(by).reduce((a, n) => a + n, 0),
    reset: () => {
      for (const k of Object.keys(by)) delete by[k];
    },
  };
}
