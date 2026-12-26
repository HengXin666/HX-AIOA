import { DatabaseSync } from "node:sqlite";

// 测试用: 用 node:sqlite 模拟 DO 的 SqlStorage (只实现服务端用到的 exec / toArray / one / rowsWritten)
export function memSql(): SqlStorage {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query: string, ...raw: unknown[]) {
      // DO 的 SqlStorage 收 ArrayBuffer 当 BLOB (如 putAvatar), node:sqlite 只收 TypedArray, 这里转一下
      const binds = raw.map((b) => (b instanceof ArrayBuffer ? new Uint8Array(b) : b));
      const st = db.prepare(query);
      const read = /^\s*(select|pragma|with|explain)/i.test(query) || /\sreturning\b/i.test(query);
      const rows = read ? (st.all(...(binds as never[])) as Record<string, unknown>[]) : [];
      // DDL 不改行; node:sqlite 的 changes 会沿用上一条 DML 的数, 这里按 0 算 (同 DO: 表已存在时 CREATE … IF NOT EXISTS 写 0)
      const ddl = /^\s*(create|drop|alter)\b/i.test(query);
      const written = read ? 0 : ddl ? (st.run(...(binds as never[])), 0) : Number(st.run(...(binds as never[])).changes);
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
}
