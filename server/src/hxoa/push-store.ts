import type { HxoaAuditEvent, HxoaPushState, HxoaTokenEvent, HxoaTokenEventKind } from "@hx-aioa/protocol";
import { ensureColumns } from "../schema";

// 推送登记: 每个账号每台 hxoad (= 一条接入) 一行; secret 是 AES-GCM 密文, 只在验签时解开, 任何读接口都不返回
// ov: 1 = 这次登记已把总览公钥交给 hxoad (#1115 P2)
export type PushRow = { conn: string; u: string; secret: string; url: string; state: HxoaPushState; tried: number; error: string; ov?: number };
type AuditRow = { id: number; at: number; got: number; event: string; tok: string; label: string; ws: string; ws_name: string; ip: string };
// 每条接入留最近这么多条令牌事件; 截断摊薄成平均每 AUDIT_TRIM 条一次 (随机, 不按全局 id 取模: 几条接入交替写时取模会让某条永远轮不到), 平均多留这么多条 (#1174)
export const AUDIT_KEEP = 500;
// 50 时每次截断要先数过 500 条找边界, 一天几十次 6 万行读; 500 时次数降十倍, 每次多删的是本来就要删的 (#1281)
export const AUDIT_TRIM = 500;

/** 推送登记与令牌事件审计 (#612 P10), 和 hxoa 接入同一个库; 心跳与在线不落库 (AGENTS.md 第 6 节), 在 PushLive 里。 */
export class PushStore {
  constructor(private readonly sql: SqlStorage) {
    sql.exec("CREATE TABLE IF NOT EXISTS hxoa_push (conn TEXT PRIMARY KEY, u TEXT NOT NULL, secret TEXT NOT NULL, url TEXT NOT NULL, state TEXT NOT NULL, tried INTEGER NOT NULL, error TEXT NOT NULL DEFAULT '')");
    sql.exec(
      "CREATE TABLE IF NOT EXISTS hxoa_push_audit (id INTEGER PRIMARY KEY AUTOINCREMENT, conn TEXT NOT NULL, u TEXT NOT NULL, at INTEGER NOT NULL, got INTEGER NOT NULL, event TEXT NOT NULL, tok TEXT NOT NULL, label TEXT NOT NULL, ws TEXT NOT NULL, ws_name TEXT NOT NULL, ip TEXT NOT NULL, UNIQUE (conn, at, event, tok))",
    );
    // 截断与分页都按 (conn, id) 走, 不再把这条接入的事件全读出来排序 (#1174)
    sql.exec("CREATE INDEX IF NOT EXISTS hxoa_push_audit_conn ON hxoa_push_audit (conn, id)");
    // 删账号按 u 删 (#1321): 没索引时每删一个账号整表扫一遍 (线上千把行); 每条事件多写 1 行索引, 一天约两百条
    sql.exec("CREATE INDEX IF NOT EXISTS hxoa_push_audit_u ON hxoa_push_audit (u)");
    ensureColumns(sql, "hxoa_push", [["ov", "INTEGER NOT NULL DEFAULT 0"]]);
  }

  get(conn: string): PushRow | null {
    return this.sql.exec<PushRow>("SELECT conn, u, secret, url, state, tried, error, ov FROM hxoa_push WHERE conn = ?", conn).toArray()[0] ?? null;
  }

  /** 登记成功时记下总览公钥是否一起交了过去。 */
  markOv(conn: string, ov: boolean): void {
    this.sql.exec("UPDATE hxoa_push SET ov = ? WHERE conn = ? AND ov != ?", ov ? 1 : 0, conn, ov ? 1 : 0);
    this.ovRows = null;
  }

  private ovRows: Pick<PushRow, "conn" | "u" | "secret">[] | null = null;
  /** 交过总览公钥的接入 (#1115 P3 转发事件用), 记在内存, 登记变了才重读。 */
  withOv(): Pick<PushRow, "conn" | "u" | "secret">[] {
    this.ovRows ??= this.sql.exec<Pick<PushRow, "conn" | "u" | "secret">>("SELECT conn, u, secret FROM hxoa_push WHERE ov = 1").toArray();
    return this.ovRows;
  }

  save(r: PushRow): void {
    this.ovRows = null;
    this.sql.exec(
      "INSERT INTO hxoa_push (conn, u, secret, url, state, tried, error) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (conn) DO UPDATE SET u = excluded.u, secret = excluded.secret, url = excluded.url, state = excluded.state, tried = excluded.tried, error = excluded.error",
      r.conn, r.u, r.secret, r.url, r.state, r.tried, r.error,
    );
  }

  mark(conn: string, state: HxoaPushState, error = ""): void {
    this.sql.exec("UPDATE hxoa_push SET state = ?, error = ? WHERE conn = ?", state, error, conn);
  }

  drop(conn: string): void {
    this.ovRows = null;
    this.sql.exec("DELETE FROM hxoa_push WHERE conn = ?", conn);
  }

  /** 记一条令牌事件; 同一条 (重放或 hxoad 重发) 返回 false 不再记。 */
  audit(conn: string, u: string, e: HxoaTokenEvent, got: number): boolean {
    const t = e.token;
    const row = this.sql.exec<{ id: number }>(
      "INSERT INTO hxoa_push_audit (conn, u, at, got, event, tok, label, ws, ws_name, ip) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING id",
      conn, u, e.at, got, e.event, t.id, t.label, e.workspace?.id ?? t.workspace, e.workspace?.name ?? "", t.lastIp ?? "",
    ).toArray()[0];
    if (!row) return false;
    if (Math.random() * AUDIT_TRIM < 1) this.sql.exec("DELETE FROM hxoa_push_audit WHERE conn = ? AND id <= (SELECT id FROM hxoa_push_audit WHERE conn = ? ORDER BY id DESC LIMIT 1 OFFSET ?)", conn, conn, AUDIT_KEEP);
    return true;
  }

  /** 新的在前; before 是上一页最后一条的 id。多取一条判断还有没有。 */
  events(conn: string, limit: number, before?: number): { events: HxoaAuditEvent[]; more: boolean } {
    const rows = this.sql
      .exec<AuditRow>("SELECT id, at, got, event, tok, label, ws, ws_name, ip FROM hxoa_push_audit WHERE conn = ? AND id < ? ORDER BY id DESC LIMIT ?", conn, before ?? Number.MAX_SAFE_INTEGER, limit + 1)
      .toArray();
    const events = rows.slice(0, limit).map(
      (r): HxoaAuditEvent => ({ id: r.id, at: r.at, got: r.got, event: r.event as HxoaTokenEventKind, tok: r.tok, label: r.label, ...(r.ws ? { ws: r.ws } : {}), ...(r.ws_name ? { wsName: r.ws_name } : {}), ...(r.ip ? { ip: r.ip } : {}) }),
    );
    return { events, more: rows.length > limit };
  }

  purge(uid: string): number {
    let n = 0;
    for (const t of ["hxoa_push", "hxoa_push_audit"]) n += this.sql.exec(`DELETE FROM ${t} WHERE u = ?`, uid).rowsWritten;
    return n;
  }
}
