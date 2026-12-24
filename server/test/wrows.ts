// 测试用: 按 CF rowsWritten 口径近似数写行 (改到的表行 + 受影响的每个索引一行; 部分索引只在语句把行写成墓碑时算)
export function wrows(sql: SqlStorage) {
  const n = { w: 0, byTable: new Map<string, number>() };
  const exec = sql.exec.bind(sql);
  const idx = new Map<string, { cols: string[]; partial: boolean }[]>();
  const indexes = (t: string) => {
    if (!idx.has(t)) {
      const list = exec(`SELECT name, partial FROM pragma_index_list('${t}')`).toArray() as { name: string; partial: number }[];
      idx.set(t, list.map((i) => ({ partial: !!i.partial, cols: (exec(`SELECT name FROM pragma_index_info('${i.name}')`).toArray() as { name: string }[]).map((c) => c.name) })));
    }
    return idx.get(t)!;
  };
  const wrap = {
    exec: (q: string, ...b: unknown[]) => {
      const r = exec(q, ...b);
      const m = /^\s*(insert(?:\s+or\s+\w+)?\s+into|update|delete\s+from)\s+(\w+)/i.exec(q);
      if (m && r.rowsWritten) {
        const t = m[2]!;
        const tomb = /deleted = 1/.test(q);
        let per = 1;
        if (/^\s*update/i.test(m[1]!)) {
          const set = (/\bset\s+(.*?)\s+where\b/is.exec(q)?.[1] ?? "").split(",").map((x) => x.split("=")[0]!.trim());
          per += indexes(t).filter((i) => (!i.partial || tomb) && i.cols.some((c) => set.includes(c))).length;
        } else per += indexes(t).filter((i) => !i.partial || tomb).length;
        n.w += r.rowsWritten * per;
        n.byTable.set(t, (n.byTable.get(t) ?? 0) + r.rowsWritten * per);
      }
      return r;
    },
  } as unknown as SqlStorage;
  return { sql: wrap, n };
}
