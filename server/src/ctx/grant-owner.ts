import type { Core } from "../core";

// 已收回令牌是谁的 (#1736 二期): 转发行留 7 天, 人员池 "近 3 天没接成" 按派活人筛行, 原来靠查此刻的令牌表认人, 令牌一收回这人的行就不算了;
// 收回 (吊销, 过期清理) 时把 gid -> 颁发人记下, 同 7 天留存 (每天的令牌清理里删), 认人先看令牌表再按主键点查这里, 查过的记在本实例内存
const TABLE = "CREATE TABLE IF NOT EXISTS ctx_gone_uid (gid TEXT PRIMARY KEY, uid TEXT NOT NULL, at INTEGER NOT NULL) WITHOUT ROWID";
const PUT = "INSERT INTO ctx_gone_uid (gid, uid, at) VALUES (?, ?, ?) ON CONFLICT (gid) DO NOTHING";
const KEEP_MS = 7 * 86_400_000;

const mem = new WeakMap<SqlStorage, Map<string, string | null>>();
function memOf(sql: SqlStorage): Map<string, string | null> {
  let m = mem.get(sql);
  if (!m) sql.exec(TABLE), mem.set(sql, (m = new Map()));
  return m;
}

/** 令牌收回时记下它是谁的。 */
export function noteGoneOwner(sql: SqlStorage, gid: string, uid: string, now = Date.now()): void {
  const m = memOf(sql);
  if (m.get(gid) === uid) return;
  sql.exec(PUT, gid, uid, now);
  m.set(gid, uid);
}

/** 这把令牌 (还在的或已收回的) 是谁颁发的; 收回早于本记录上线的认不出, 给 undefined。 */
export function grantOwnerOf(core: Core, gid: string): string | undefined {
  const live = core.ctx.store.grant(gid)?.uid;
  if (live) return live;
  const sql = core.ctx.store.sql;
  const m = memOf(sql);
  if (!m.has(gid)) m.set(gid, sql.exec<{ uid: string }>("SELECT uid FROM ctx_gone_uid WHERE gid = ?", gid).toArray()[0]?.uid ?? null);
  return m.get(gid) ?? undefined;
}

/** 每天清理: 过了留存的删掉。 */
export function pruneGoneOwners(sql: SqlStorage, now = Date.now()): void {
  memOf(sql);
  sql.exec("DELETE FROM ctx_gone_uid WHERE at < ?", now - KEEP_MS);
  mem.delete(sql);
}
