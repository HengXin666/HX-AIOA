import { OPEN } from "./store-schema";

const QUEUED_GONE = "令牌已收回, 排着队的这次没转出去";

/**
 * 每天清理里处理已不在的令牌 (#1043): 只按这次过期的与吊销时记下的 gid 走主键前缀删触发, 会话, 跨群读记录。
 * 转发行 (#1736) 是调度统计, 派活没接成, 回执观测与每日汇总的计数源, 不随吊销删 (原来用完即收的临时令牌一吊销,
 * 它近 3 天的派活, 超时, 拒接就从统计里没了), 照 7 天留存删; 永远轮不到的排队行落定成失败 (不删, 派活数不缩水)。
 */
export function dropGone(sql: SqlStorage, gone: Iterable<string>, now: number, drop: (gid: string) => void): void {
  for (const gid of gone) {
    for (const t of ["ctx_cause", "ctx_session", "ctx_read"]) sql.exec(`DELETE FROM ${t} WHERE gid = ?`, gid);
    sql.exec(`UPDATE ctx_bridge INDEXED BY ctx_bridge_gopen SET state = 'failed', reason = ?, done = ? WHERE gid = ? AND ${OPEN} AND state = 'queued'`, QUEUED_GONE, now, gid);
    drop(gid);
  }
}
