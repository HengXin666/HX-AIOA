// 启动一次性迁移账本 (#1194): 每段迁移挂在 ev_meta 的完成标记上, 唤醒时一条语句读全部标记, 都做完就一段也不跑。
// 每段自己在做完时写标记 (与迁移同一事务); 没法做完 (如母号还没初始化) 不写, 下次唤醒再跑。
import { stable } from "./schema-ver";
export type Migration = { keys: readonly string[]; run: () => unknown };

export function markDone(sql: SqlStorage, key: string, now = Date.now()): void {
  sql.exec("INSERT INTO ev_meta (k, v) VALUES (?, ?) ON CONFLICT DO NOTHING", key, now);
}

export function doneKeys(sql: SqlStorage, keys: readonly string[]): Set<string> {
  if (!keys.length) return new Set();
  return new Set(stable<{ k: string }>(sql, "ev_meta", `SELECT k FROM ev_meta WHERE k IN (${keys.map(() => "?").join(", ")})`, ...keys).map((r) => r.k));
}

/** 按顺序跑还没完成的段, 返回跑了几段。 */
export async function runMigrations(sql: SqlStorage, list: readonly Migration[]): Promise<number> {
  const done = doneKeys(sql, list.flatMap((m) => m.keys));
  let n = 0;
  for (const m of list) {
    if (m.keys.every((k) => done.has(k))) continue;
    await m.run();
    n++;
  }
  return n;
}
