import { QUOTA_FAIL_MS, QUOTA_KNOWN_MS, QUOTA_RETRY_MS, QUOTA_WHOLE_OFF_MS, bookDueAt, bookFail, cloudQuotaLeft, type AgentsBook, type CloudQuotaAccount, type QuotaBook } from "@hx-aioa/protocol";
import { agentsTouch } from "../ctx/agents-touch";

// 额度读数簿 (#1783, #1808): 所有取额度的入口读到的账号读数都记这里, 人员池只从这里回填; 按 (颁发人, 网关) 一本,
// 内存一份, Hub SQLite 每本一行 (整本 JSON), 有新读数时最多 FLUSH_MS 写一次, Hub 回收后第一次用到读一行接上; 判定在协议 agents-book.ts (读副本合成同一份, #1803)
export { QUOTA_FAIL_MS, QUOTA_KNOWN_MS, QUOTA_REFRESH_MS, QUOTA_RETRY_MS, QUOTA_WHOLE_OFF_MS } from "@hx-aioa/protocol";
export const QUOTA_FLUSH_MS = 10 * 60_000;
const KNOWN_MAX = 4096;
const TABLE = "ctx_quota_book";

type Book = { rows: Map<string, { q: CloudQuotaAccount; at: number }>; fails: Map<string, { error: string; at: number }>; tried: Map<string, number>; flushed: number; dirty: boolean };
const books = new Map<string, Book>();
const wholeOff = new Map<string, number>();
let sql: SqlStorage | null = null;
const keyOf = (uid: string, gw: string) => `${uid}\n${gw}`;

/** Hub 唤醒时绑上它的 SQLite (CtxStore 构造); 不绑只在内存。 */
export function bindQuotaBook(s: SqlStorage): void {
  s.exec(`CREATE TABLE IF NOT EXISTS ${TABLE} (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID`);
  sql = s;
  books.clear();
}

function load(k: string, now: number): Book["rows"] {
  const rows: Book["rows"] = new Map();
  const v = sql?.exec<{ v: string }>(`SELECT v FROM ${TABLE} WHERE k = ?`, k).toArray()[0]?.v;
  try {
    for (const [id, at, q] of v ? (JSON.parse(v) as [string, number, CloudQuotaAccount][]) : []) if (now - at < QUOTA_KNOWN_MS) rows.set(id, { q, at });
  } catch {
    rows.clear();
  }
  return rows;
}

function bookOf(uid: string, gw: string, now: number): Book {
  const k = keyOf(uid, gw);
  let b = books.get(k);
  if (!b) books.set(k, (b = { rows: load(k, now), fails: new Map(), tried: new Map(), flushed: 0, dirty: false }));
  return b;
}

function flush(uid: string, gw: string, b: Book, now: number): void {
  if (!sql || !b.dirty || now - b.flushed < QUOTA_FLUSH_MS) return;
  const v = JSON.stringify([...b.rows].filter(([, r]) => now - r.at < QUOTA_KNOWN_MS).map(([id, r]) => [id, r.at, r.q]));
  sql.exec(`INSERT INTO ${TABLE} (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v`, keyOf(uid, gw), v);
  b.flushed = now;
  b.dirty = false;
}

/** 记下读得出剩余的读数 (出错或没有读数的不记), 清掉这个账号的失败记录; 超过上限丢最早记的。 */
export function rememberQuota(uid: string, gw: string, list: Iterable<CloudQuotaAccount>, now = Date.now()): void {
  const b = bookOf(uid, gw, now);
  for (const q of list) {
    if (!q.accountId || cloudQuotaLeft(q) === undefined) continue;
    b.rows.delete(q.accountId);
    b.rows.set(q.accountId, { q, at: now });
    b.fails.delete(q.accountId);
    b.dirty = true;
    if (b.rows.size > KNOWN_MAX) b.rows.delete(b.rows.keys().next().value as string);
    agentsTouch();
  }
  flush(uid, gw, b, now);
}

/** 补读失败: 记原因, QUOTA_FAIL_MS 内不再补读。 */
export function quotaReadFailed(uid: string, gw: string, accountId: string, error: string, now = Date.now()): void {
  bookOf(uid, gw, now).fails.set(accountId, { error, at: now });
  agentsTouch();
}

/** 排进了补读 (结果可能晚到或超时): QUOTA_RETRY_MS 内不再排。 */
export function quotaTried(uid: string, gw: string, accountId: string, now = Date.now()): void {
  bookOf(uid, gw, now).tried.set(accountId, now);
  agentsTouch();
}

/** 上次排进补读的时刻, 没排过给 0 (越小越该先排)。 */
export const quotaTriedAt = (uid: string, gw: string, accountId: string, now = Date.now()): number => bookOf(uid, gw, now).tried.get(accountId) ?? 0;

/** QUOTA_KNOWN_MS 内的最近读数; 过期的顺手删掉。 */
export function knownQuota(uid: string, gw: string, accountId: string, now = Date.now()): CloudQuotaAccount | undefined {
  const b = bookOf(uid, gw, now);
  const hit = b.rows.get(accountId);
  if (!hit) return undefined;
  if (now - hit.at < QUOTA_KNOWN_MS) return hit.q;
  b.rows.delete(accountId);
  return undefined;
}

/** 近期补读失败的原因; 没失败或已过退避给 undefined。 */
export const quotaFailText = (uid: string, gw: string, accountId: string, now = Date.now()): string | undefined => bookFail(bookOf(uid, gw, now), accountId, now);

/** 该补读的时刻 (协议 bookDueAt): 不该补给 undefined, 越小越该先补。 */
export const quotaDueAt = (uid: string, gw: string, accountId: string, now = Date.now()): number | undefined => bookDueAt(bookOf(uid, gw, now), accountId, now);

/** 人员池判定用的一本 (协议 QuotaBook 视图, 过期的由判定按时刻算)。 */
export const quotaBookOf = (uid: string, gw: string, now = Date.now()): QuotaBook => bookOf(uid, gw, now);

/** 整份 /quota 的结果: 失败记熔断, 成功解除。 */
export function noteWholeQuota(uid: string, gw: string, ok: boolean, now = Date.now()): void {
  const k = keyOf(uid, gw);
  const was = wholeOff.get(k);
  if (ok) wholeOff.delete(k);
  else wholeOff.set(k, now + QUOTA_WHOLE_OFF_MS);
  if (was !== wholeOff.get(k)) agentsTouch();
}

/** 人员池镜像 (#1803): 这一本此刻还作数的读数, 失败, 排过的, 与整份熔断到哪一刻; next 是下一次要代取的。 */
export function bookMirror(uid: string, gw: string, next: string[], now = Date.now()): AgentsBook {
  const b = bookOf(uid, gw, now);
  return {
    gateway: gw,
    rows: [...b.rows].flatMap(([id, r]) => (now - r.at < QUOTA_KNOWN_MS ? [[id, r.at, r.q] as [string, number, CloudQuotaAccount]] : [])),
    fails: [...b.fails].flatMap(([id, f]) => (now - f.at < QUOTA_FAIL_MS ? [[id, f.error, f.at] as [string, string, number]] : [])),
    tried: [...b.tried].flatMap(([id, at]) => (now - at < QUOTA_RETRY_MS ? [[id, at] as [string, number]] : [])),
    off: Math.max(0, wholeOff.get(keyOf(uid, gw)) ?? 0),
    next,
  };
}

/** 整份 /quota 在熔断里: 人员池不取整份, 改逐个补读。 */
export const wholeQuotaOff = (uid: string, gw: string, now = Date.now()): boolean => (wholeOff.get(keyOf(uid, gw)) ?? 0) > now;

/** 单测用: 相当于 Hub 被回收 (内存清空, SQLite 还在)。 */
export const resetKnownQuota = () => (books.clear(), wholeOff.clear());
