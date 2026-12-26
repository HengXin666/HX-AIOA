import { stable } from "../schema";

// 该不该回执在落定时记下 (#1736 二期): 观测与每日汇总只认这份, 不在读时按此刻有没有订阅, 令牌还在不在, 原消息还在不在反推;
// 部署, 重启, 订阅断开重连都不改历史回合的分母。一回合一行 (起回合那条 @ 的 gid + seq), 同转发行 7 天留存, 在每天的令牌清理里删 (pruneGrants);
// 读按主键点查, 查到的 (含查不到) 记在本实例内存, 不在唤醒时整表读
const TABLE = "CREATE TABLE IF NOT EXISTS ctx_rcpt_due (gid TEXT NOT NULL, seq INTEGER NOT NULL, due INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (gid, seq)) WITHOUT ROWID";
const PUT = "INSERT INTO ctx_rcpt_due (gid, seq, due, at) VALUES (?, ?, ?, ?) ON CONFLICT (gid, seq) DO UPDATE SET due = excluded.due, at = excluded.at";
const GET = "SELECT due FROM ctx_rcpt_due WHERE gid = ? AND seq = ?";
// 起记时刻: 这之后落定却没有记录的回合 (落定没走 turnSettled) 由调用方按回合本身判 (不看订阅), 之前的算 "没记判定" 不计
const MARK_FROM = "rcpt_due_from";
export const RCPT_DUE_KEEP_MS = 7 * 86_400_000;

type Mem = { from: number; due: Map<string, boolean | null> };
const mem = new WeakMap<SqlStorage, Mem>();
const keyOf = (gid: string, seq: number) => `${gid}|${seq}`;

function memOf(sql: SqlStorage, now: number): Mem {
  let m = mem.get(sql);
  if (m) return m;
  sql.exec(TABLE);
  const had = stable<{ v: string }>(sql, "ctx_mark", "SELECT v FROM ctx_mark WHERE k = ?", MARK_FROM)[0]?.v;
  if (!had) sql.exec("INSERT INTO ctx_mark (k, v) VALUES (?, ?) ON CONFLICT (k) DO NOTHING", MARK_FROM, String(now));
  mem.set(sql, (m = { from: Number(had ?? now), due: new Map() }));
  return m;
}

/** 落定时记下这一回合该不该回执 (同一回合再落定以最后一次为准)。 */
export function noteReceiptDue(sql: SqlStorage, gid: string, seq: number, due: boolean, now = Date.now()): void {
  const m = memOf(sql, now);
  sql.exec(PUT, gid, seq, due ? 1 : 0, now);
  m.due.set(keyOf(gid, seq), due);
}

function dueRow(sql: SqlStorage, m: Mem, gid: string, seq: number): boolean | null {
  const k = keyOf(gid, seq);
  if (m.due.has(k)) return m.due.get(k)!;
  const r = sql.exec<{ due: number }>(GET, gid, seq).toArray()[0];
  const v = r ? r.due === 1 : null;
  m.due.set(k, v);
  return v;
}

/** 一回合 (并成一回合的几条 @) 落定时的判定: 任一条记了应回执就是应回执; 都记了不应回执就不算; 没有记录时, 起记之后落定的给 null (落定漏走了判定, 调用方按回合本身判), 之前的给 undefined (没记判定, 不计)。 */
export function receiptDueOf(sql: SqlStorage, rows: readonly { gid: string; seq: number }[], done: number, now = Date.now()): boolean | null | undefined {
  const m = memOf(sql, now);
  const got = rows.map((r) => dueRow(sql, m, r.gid, r.seq)).filter((v): v is boolean => v !== null);
  if (got.length) return got.some(Boolean);
  return done >= m.from ? null : undefined;
}

/** 每天清理: 过了留存的判定删掉 (与转发行同 7 天)。 */
export function pruneReceiptDue(sql: SqlStorage, now = Date.now()): void {
  sql.exec(TABLE);
  sql.exec("DELETE FROM ctx_rcpt_due WHERE at < ?", now - RCPT_DUE_KEEP_MS);
  mem.delete(sql);
}
