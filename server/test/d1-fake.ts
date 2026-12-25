import { DatabaseSync } from "node:sqlite";

// 测试用 D1 (prepare / bind / all / first / run / batch) 套在 node:sqlite 上, 并计数
// 口径: 写行 = 每条语句改了的行数 x (1 + 那张表的二级索引数), 近似 CF "写一行时每个涉及的索引各多算一行"; UPDATE 不管改没改到索引列都按全部索引算 (上界)
// 读行 = SELECT 返回的行数 (只读计数表或按索引倒序取 LIMIT 时等于扫描行数; 其余是下界); 语句数 = 每次 prepare 后执行的条数, batch 里每条各算一次
export type D1Stat = { sql: string; read: number; written: number };

export function fakeD1({ maxStmtBytes = 100_000 }: { maxStmtBytes?: number } = {}) {
  const db = new DatabaseSync(":memory:");
  const log: D1Stat[] = [];
  const tableOf = (q: string) => /^\s*(?:INSERT(?:\s+OR\s+\w+)?\s+INTO|UPDATE(?:\s+OR\s+\w+)?|DELETE\s+FROM|REPLACE\s+INTO)\s+(\w+)/i.exec(q)?.[1];
  const indexes = (t: string) => (db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL").get(t) as { n: number }).n;
  const exec = (q: string, args: unknown[]) => {
    // 真 D1 单条 SQL 上限 100 KB (按 UTF-8 字节)
    if (Buffer.byteLength(q, "utf8") > maxStmtBytes) throw new Error(`D1_ERROR: statement too long: SQLITE_TOOBIG (${Buffer.byteLength(q, "utf8")} > ${maxStmtBytes} bytes)`);
    const st = db.prepare(q);
    if (/^\s*(select|with)\b/i.test(q)) {
      const rows = st.all(...(args as never[])) as Record<string, unknown>[];
      log.push({ sql: q, read: rows.length, written: 0 });
      return { results: rows, meta: { changes: 0, rows_read: rows.length, rows_written: 0 } };
    }
    const changes = Number(st.run(...(args as never[])).changes);
    const t = /^\s*(create|drop|alter)\b/i.test(q) ? undefined : tableOf(q);
    const written = t ? changes * (1 + indexes(t)) : 0;
    log.push({ sql: q, read: 0, written });
    return { results: [], meta: { changes: t ? changes : 0, rows_read: 0, rows_written: written } };
  };
  const stmt = (q: string, args: unknown[] = []) => ({
    bind: (...a: unknown[]) => stmt(q, a),
    all: async () => ({ success: true, ...exec(q, args) }),
    first: async (col?: string) => {
      const r = exec(q, args).results[0];
      return r ? (col ? r[col] : r) : null;
    },
    run: async () => ({ success: true, ...exec(q, args) }),
    _q: q,
    _a: args,
  });
  const d1 = {
    prepare: (q: string) => stmt(q),
    batch: async (list: { _q: string; _a: unknown[] }[]) => {
      db.exec("BEGIN");
      try {
        const out = list.map((s) => ({ success: true, ...exec(s._q, s._a) }));
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  } as unknown as D1Database;
  const sum = (f: (s: D1Stat) => number) => log.reduce((n, s) => n + f(s), 0);
  return {
    d1,
    db,
    log,
    read: () => sum((s) => s.read),
    written: () => sum((s) => s.written),
    statements: () => log.length,
    reset: () => void (log.length = 0),
  };
}
