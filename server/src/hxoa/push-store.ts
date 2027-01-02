import type { HxoaAuditEvent, HxoaPushState, HxoaTokenEventKind } from "@hx-aioa/protocol";
import { ensureColumns } from "../schema";
import { adoptLegacy, HT } from "./tables";

// 推送登记: 每个账号每台 hxoad (= 一条接入) 一行; secret 是 AES-GCM 密文, 只在验签时解开, 任何读接口都不返回
// ov: 1 = 这次登记已把总览公钥交给 hxoad (#1115 P2); due: 1 = 盘面有这条接入上报的行被打回, 还没随推送回应告诉 hxoad (#2622)
export type PushRow = { conn: string; u: string; secret: string; url: string; state: HxoaPushState; tried: number; error: string; ov?: number; due?: number };
type AuditRow = { id: number; at: number; got: number; event: string; tok: string; label: string; ws: string; ws_name: string; ip: string };
/**
 * 推送登记与令牌事件审计 (#612 P10), 和 hxoa 接入同一个库; 心跳与在线不落库 (AGENTS.md 第 6 节), 在 PushLive 里。
 * hxoa_push_audit 自 #1355 冻结: 不再写入也不再截断 (令牌事件去重在 PushLive 内存里, 审计由 hxoad 自己留, 浏览器直连读),
 * 只剩 #1355 前的历史给 events() 只读兜底, purge() 删账号时照样清 (里面有对方 IP)。
 */
export class PushStore {
  constructor(private readonly sql: SqlStorage) {
    adoptLegacy(sql, "push");
    adoptLegacy(sql, "push_audit");
    sql.exec(`CREATE TABLE IF NOT EXISTS ${HT.push} (conn TEXT PRIMARY KEY, u TEXT NOT NULL, secret TEXT NOT NULL, url TEXT NOT NULL, state TEXT NOT NULL, tried INTEGER NOT NULL, error TEXT NOT NULL DEFAULT '')`);
    sql.exec(
      `CREATE TABLE IF NOT EXISTS ${HT.pushAudit} (id INTEGER PRIMARY KEY AUTOINCREMENT, conn TEXT NOT NULL, u TEXT NOT NULL, at INTEGER NOT NULL, got INTEGER NOT NULL, event TEXT NOT NULL, tok TEXT NOT NULL, label TEXT NOT NULL, ws TEXT NOT NULL, ws_name TEXT NOT NULL, ip TEXT NOT NULL, UNIQUE (conn, at, event, tok))`,
    );
    // 建表与索引留着: 新库上读兜底不报错; 分页按 (conn, id) 走 (#1174)
    sql.exec(`CREATE INDEX IF NOT EXISTS ${HT.pushAuditConn} ON ${HT.pushAudit} (conn, id)`);
    // 删账号按 u 删 (#1321): 没索引时每删一个账号整表扫一遍 (线上千把行)
    sql.exec(`CREATE INDEX IF NOT EXISTS ${HT.pushAuditU} ON ${HT.pushAudit} (u)`);
    ensureColumns(sql, `${HT.push}`, [
      ["ov", "INTEGER NOT NULL DEFAULT 0"],
      ["due", "INTEGER NOT NULL DEFAULT 0"],
    ]);
  }

  // 按接入记住的登记行 (#21337): 回调与每条消息的推送每次都按 conn 读一行 (线上每小时 500+ 次), 写这张表的都在本类里, 写时作废
  private rows = new Map<string, PushRow | null>();
  get(conn: string): PushRow | null {
    if (!this.rows.has(conn)) this.rows.set(conn, this.sql.exec<PushRow>(`SELECT conn, u, secret, url, state, tried, error, ov, due FROM ${HT.push} WHERE conn = ?`, conn).toArray()[0] ?? null);
    const r = this.rows.get(conn);
    return r ? { ...r } : null;
  }

  /** 登记成功时记下总览公钥是否一起交了过去。 */
  markOv(conn: string, ov: boolean): void {
    this.sql.exec(`UPDATE ${HT.push} SET ov = ? WHERE conn = ? AND ov != ?`, ov ? 1 : 0, conn, ov ? 1 : 0);
    this.ovRows = null;
    this.rows.delete(conn);
  }

  /** 盘面打回待告诉的标记: 变了才写一行。 */
  markDue(conn: string, due: boolean): void {
    this.sql.exec(`UPDATE ${HT.push} SET due = ? WHERE conn = ? AND due != ?`, due ? 1 : 0, conn, due ? 1 : 0);
    this.rows.delete(conn);
  }

  private ovRows: Pick<PushRow, "conn" | "u" | "secret">[] | null = null;
  /** 交过总览公钥的接入 (#1115 P3 转发事件用), 记在内存, 登记变了才重读。 */
  withOv(): Pick<PushRow, "conn" | "u" | "secret">[] {
    this.ovRows ??= this.sql.exec<Pick<PushRow, "conn" | "u" | "secret">>(`SELECT conn, u, secret FROM ${HT.push} WHERE ov = 1`).toArray();
    return this.ovRows;
  }

  private allRows: Pick<PushRow, "conn" | "u" | "secret">[] | null = null;
  /** 全部推送登记 (#1376 签名读关注清单逐条验签用), 记在内存, 登记变了才重读。 */
  all(): Pick<PushRow, "conn" | "u" | "secret">[] {
    this.allRows ??= this.sql.exec<Pick<PushRow, "conn" | "u" | "secret">>(`SELECT conn, u, secret FROM ${HT.push}`).toArray();
    return this.allRows;
  }

  save(r: PushRow): void {
    this.ovRows = null;
    this.rows.delete(r.conn);
    this.allRows = null;
    this.sql.exec(
      `INSERT INTO ${HT.push} (conn, u, secret, url, state, tried, error) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (conn) DO UPDATE SET u = excluded.u, secret = excluded.secret, url = excluded.url, state = excluded.state, tried = excluded.tried, error = excluded.error`,
      r.conn, r.u, r.secret, r.url, r.state, r.tried, r.error,
    );
  }

  mark(conn: string, state: HxoaPushState, error = ""): void {
    this.rows.delete(conn);
    this.sql.exec(`UPDATE ${HT.push} SET state = ?, error = ? WHERE conn = ?`, state, error, conn);
  }

  drop(conn: string): void {
    this.ovRows = null;
    this.rows.delete(conn);
    this.allRows = null;
    this.sql.exec(`DELETE FROM ${HT.push} WHERE conn = ?`, conn);
  }

  /** 冻结表只读兜底 (#1355 前的历史): 新的在前; before 是上一页最后一条的 id。多取一条判断还有没有。 */
  events(conn: string, limit: number, before?: number): { events: HxoaAuditEvent[]; more: boolean } {
    const rows = this.sql
      .exec<AuditRow>(`SELECT id, at, got, event, tok, label, ws, ws_name, ip FROM ${HT.pushAudit} WHERE conn = ? AND id < ? ORDER BY id DESC LIMIT ?`, conn, before ?? Number.MAX_SAFE_INTEGER, limit + 1)
      .toArray();
    const events = rows.slice(0, limit).map(
      (r): HxoaAuditEvent => ({ id: r.id, at: r.at, got: r.got, event: r.event as HxoaTokenEventKind, tok: r.tok, label: r.label, ...(r.ws ? { ws: r.ws } : {}), ...(r.ws_name ? { wsName: r.ws_name } : {}), ...(r.ip ? { ip: r.ip } : {}) }),
    );
    return { events, more: rows.length > limit };
  }

  purge(uid: string): number {
    this.ovRows = null;
    this.rows.clear();
    this.allRows = null;
    let n = 0;
    for (const t of [`${HT.push}`, `${HT.pushAudit}`]) n += this.sql.exec(`DELETE FROM ${t} WHERE u = ?`, uid).rowsWritten;
    return n;
  }
}
