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
