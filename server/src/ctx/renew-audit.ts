import type { CtxRenewAudit } from "@hx-aioa/protocol";

// 自动重接审计 (#2142, #2107 遗留): 调度复用旧接入进新议题或需重接时, reuseBridge 收回旧令牌, bridgeCore 新接; 每次重接一行进 Hub 库 ctx_renew,
// 事后能指出 "哪次自动重接, 收回了哪把, 新开了哪把, 为什么"。只在真的重接时写 (换议题或需重接), 不碰派活与转发的热路径; 留 90 天
export const RENEW_KEEP_MS = 90 * 86_400_000;
export const RENEW_LIST_MAX = 200;
const RENEW_LIST_DEFAULT = 50;
const COLS = "at, uid, old_gid, new_gid, gateway, agent_id, account_id, name, room, topic, from_topic, why, ok, error";

type Row = { at: number; uid: string; old_gid: string; new_gid: string; gateway: string; agent_id: string; account_id: string; name: string; room: string; topic: number | null; from_topic: number | null; why: string; ok: number; error: string };

export function renewSchema(sql: SqlStorage): void {
  sql.exec("CREATE TABLE IF NOT EXISTS ctx_renew (at INTEGER NOT NULL, uid TEXT NOT NULL, old_gid TEXT NOT NULL, new_gid TEXT NOT NULL, gateway TEXT NOT NULL, agent_id TEXT NOT NULL, account_id TEXT NOT NULL, name TEXT NOT NULL, room TEXT NOT NULL, topic INTEGER, from_topic INTEGER, why TEXT NOT NULL, ok INTEGER NOT NULL, error TEXT NOT NULL)");
}

/** 记一次自动重接; 顺手删超期的 (重接本身少, 不另开清理)。记不下只打日志, 不挡派活。 */
export function noteRenew(sql: SqlStorage, a: CtxRenewAudit): void {
  try {
    sql.exec(`INSERT INTO ctx_renew (${COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, a.at, a.uid, a.oldGid, a.newGid, a.gateway, a.agentId, a.accountId, a.name, a.room, a.topic ?? null, a.fromTopic ?? null, a.why, a.ok ? 1 : 0, a.error ?? "");
    sql.exec("DELETE FROM ctx_renew WHERE at < ?", a.at - RENEW_KEEP_MS);
  } catch (e) {
    console.warn("自动重接审计没记下:", e, a);
  }
}

const toAudit = (r: Row): CtxRenewAudit => ({
  at: r.at, uid: r.uid, oldGid: r.old_gid, newGid: r.new_gid, gateway: r.gateway, agentId: r.agent_id, accountId: r.account_id, name: r.name, room: r.room,
  ...(r.topic != null ? { topic: r.topic } : {}), ...(r.from_topic != null ? { fromTopic: r.from_topic } : {}), why: r.why, ok: !!r.ok, ...(r.error ? { error: r.error } : {}),
});

/** 颁发人的重接记录, 新的在前; gid 给了就只要旧令牌或新令牌是它的。 */
export function listRenew(sql: SqlStorage, uid: string, o: { gid?: string; limit?: number } = {}): CtxRenewAudit[] {
  const limit = Math.min(Math.max(1, Math.floor(o.limit ?? RENEW_LIST_DEFAULT)), RENEW_LIST_MAX);
  const rows = o.gid
    ? sql.exec<Row>(`SELECT ${COLS} FROM ctx_renew WHERE uid = ? AND (old_gid = ? OR new_gid = ?) ORDER BY at DESC LIMIT ?`, uid, o.gid, o.gid, limit).toArray()
    : sql.exec<Row>(`SELECT ${COLS} FROM ctx_renew WHERE uid = ? ORDER BY at DESC LIMIT ?`, uid, limit).toArray();
  return rows.map(toAudit);
}
