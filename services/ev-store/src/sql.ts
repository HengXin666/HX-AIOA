import { DatabaseSync } from "node:sqlite";

const READ = /^\s*(select|pragma|with|explain)/i;
const RETURNING = /\sreturning\b/i;
const DDL = /^\s*(create|drop|alter)\b/i;

/** node:sqlite 包成 DO 的 SqlStorage (EventStore 只用 exec / toArray / one / rowsWritten); 库文件放持久卷, WAL 让读不挡写。 */
export function fileSql(path: string): { sql: SqlStorage; tx: (fn: () => void) => void; close: () => void } {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA synchronous = NORMAL");
  const sql = {
    exec(query: string, ...binds: unknown[]) {
      const st = db.prepare(query);
      const args = binds.map((b) => (b === undefined ? null : typeof b === "boolean" ? Number(b) : b)) as never[];
      const read = READ.test(query) || RETURNING.test(query);
      const rows = read ? (st.all(...args) as Record<string, unknown>[]) : [];
      const written = read ? 0 : DDL.test(query) ? (st.run(...args), 0) : Number(st.run(...args).changes);
      return {
        toArray: () => rows,
        one: () => {
          if (rows.length !== 1) throw new Error(`期望 1 行, 实际 ${rows.length}`);
          return rows[0];
        },
        rowsWritten: written,
      };
    },
  } as unknown as SqlStorage;
  const tx = (fn: () => void) => {
    db.exec("BEGIN");
    try {
      fn();
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  };
  return { sql, tx, close: () => db.close() };
}
