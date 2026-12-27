import type { Core } from "../core";
import { OPEN, markCtx } from "./store-schema";

const MARK_GONE_DUE = "gone-due-23111"; // 上次每天清理的时刻: 在它之前吊销的令牌到期
/** 每轮清理最多收几把已不在的令牌 (删对话, 触发, 跨群读, 排队行落定失败)。 */
export const GONE_BATCH = 10;
const GOPEN = "ctx_bridge INDEXED BY ctx_bridge_gopen";
export const GONE_REASON = "令牌已收回, 排着队的这次没转出去";

/**
 * 已不在的令牌的收尾 (#1043 走主键前缀删, #23111 分批): 每天清理划到期线 (墙钟与 now 的大者, 这次清理前刚收回的过期令牌也算到期), 只收一批,
 * 其余搭半小时清理接着收; 当天吊销的 (at 在线后) 照旧留到下一次每天清理之后。转发行是调度统计的计数源, 不随吊销删 (#1736)。
 */
export class GoneSweep {
  private due: number;

  constructor(private readonly sql: () => SqlStorage, marks: Map<string, string>, private readonly onDone: (gids: ReadonlySet<string>, now: number) => void) {
    this.due = Number(marks.get(MARK_GONE_DUE) ?? 0);
  }

  /** 每天清理: 这次过期的记进 ctx_gone, 划到期线, 收一批。 */
  daily(expired: readonly string[], now: number): number {
    const due = Math.max(now, Date.now());
    for (const id of expired) this.sql().exec("INSERT OR IGNORE INTO ctx_gone (gid, at) VALUES (?, ?)", id, due);
    this.due = due;
    markCtx(this.sql(), MARK_GONE_DUE, String(due));
    return this.sweep();
  }

  /** 到期的收一批, 返回收了几把; 没有到期的不读表。 */
  sweep(limit = GONE_BATCH): number {
    if (!this.due) return 0;
    const sql = this.sql();
    const gids = sql.exec<{ gid: string }>("SELECT gid FROM ctx_gone INDEXED BY ctx_gone_at WHERE at <= ? LIMIT ?", this.due, limit).toArray().map((r) => r.gid);
    const now = Date.now();
    for (const gid of gids) {
      for (const t of ["ctx_cause", "ctx_session", "ctx_read"]) sql.exec(`DELETE FROM ${t} WHERE gid = ?`, gid);
      sql.exec(`UPDATE ${GOPEN} SET state = 'failed', reason = ?, done = ? WHERE gid = ? AND ${OPEN} AND state = 'queued'`, GONE_REASON, now, gid);
      sql.exec("DELETE FROM ctx_gone WHERE gid = ?", gid);
    }
    if (gids.length) this.onDone(new Set(gids), now);
    if (gids.length < limit) this.due = 0;
    return gids.length;
  }
}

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
