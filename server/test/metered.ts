import { memKv } from "./github-kv";
import { memSql } from "./sql";

// 测试用: 给 memSql / memKv 计数, 读语句按返回行数算 rowsRead, 写按 rowsWritten; KV 读按键数算
export type SqlStat = { q: string; read: number; written: number };

export function meteredSql(base: SqlStorage = memSql()) {
  const log: SqlStat[] = [];
  const sql = {
    exec(q: string, ...binds: SqlStorageValue[]) {
      const cur = base.exec(q, ...binds);
      const rows = cur.toArray();
      log.push({ q, read: rows.length, written: cur.rowsWritten });
      return { toArray: () => rows, one: () => cur.one(), rowsWritten: cur.rowsWritten };
    },
  } as unknown as SqlStorage;
  const sum = (f: (s: SqlStat) => number, re?: RegExp) => log.filter((s) => !re || re.test(s.q)).reduce((n, s) => n + f(s), 0);
  return {
    sql,
    base,
    log,
    rowsRead: (re?: RegExp) => sum((s) => s.read, re),
    rowsWritten: (re?: RegExp) => sum((s) => s.written, re),
    statements: (re?: RegExp) => log.filter((s) => !re || re.test(s.q)),
    reset: () => void (log.length = 0),
  };
}

export function meteredKv(kv = memKv()) {
  let reads = 0;
  let deletes = 0;
  // 读写过的键, 按键名前缀筛着数
  const got: string[] = [];
  const put: string[] = [];
  const s = kv.storage as unknown as { get(k: string | string[]): Promise<unknown>; put(k: unknown, v?: unknown): Promise<void>; delete(k: string | string[]): Promise<unknown> };
  const storage = {
    get: (k: string | string[]) => ((reads += Array.isArray(k) ? k.length : 1), got.push(...(Array.isArray(k) ? k : [k])), s.get(k)),
    put: (k: unknown, v?: unknown) => (put.push(...(typeof k === "string" ? [k] : Object.keys(k as object))), s.put(k, v)),
    delete: (k: string | string[]) => ((deletes += Array.isArray(k) ? k.length : 1), s.delete(k)),
  } as unknown as DurableObjectStorage;
  let w0 = 0;
  let r0 = 0;
  let d0 = 0;
  return {
    map: kv.map,
    storage,
    reads: () => reads - r0,
    writes: () => kv.writes() - w0,
    deletes: () => deletes - d0,
    readKeys: (re: RegExp) => got.filter((k) => re.test(k)).length,
    putKeys: (re: RegExp) => put.filter((k) => re.test(k)).length,
    reset: () => void ((w0 = kv.writes()), (r0 = reads), (d0 = deletes), (got.length = 0), (put.length = 0)),
  };
}
